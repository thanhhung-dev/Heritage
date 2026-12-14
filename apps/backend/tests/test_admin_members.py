"""Members contracts with real auth, Argon2 and an isolated SQLite database."""
import unittest
from apps.backend.api.admin import members
from apps.backend.shared import security
from apps.backend.tests import test_admin_auth as fixtures


class AdminMembersTests(unittest.TestCase):
    setUpClass = classmethod(fixtures.AdminAuthTests.setUpClass.__func__)
    create_database = fixtures.AdminAuthTests.create_database
    sql = fixtures.AdminAuthTests.sql
    login = fixtures.AdminAuthTests.login
    headers = staticmethod(fixtures.AdminAuthTests.headers)

    def setUp(self):
        fixtures.AdminAuthTests.setUp(self)
        self.app.include_router(members.router)
        self.admin = self.headers(self.login().json()['access_token'])

    def account(self, identifier=2):
        return next(row for row in self.client.get('/api/admin/members', headers=self.admin).json()['items'] if row['id'] == identifier)

    def patch(self, values, identifier=2, timestamp=None):
        return self.client.patch(f'/api/admin/members/{identifier}', headers=self.admin,
            json={'expected_updated_at': timestamp or self.account(identifier)['updated_at'], **values})

    def test_real_rows_roles_pagination_and_response_privacy(self):
        response = self.client.get('/api/admin/members?limit=1', headers=self.admin)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['total'], 2)
        self.assertEqual(response.json()['items'][0]['username'], 'admin')
        cursor = response.json()['next_cursor']
        page = self.client.get('/api/admin/members', params={'cursor': cursor}, headers=self.admin).json()
        self.assertEqual([row['id'] for row in page['items']], [2])
        self.assertIsNone(page['next_cursor'])
        self.assertNotIn('password_hash', response.text)
        self.assertNotIn('token_version', response.text)
        self.assertEqual(self.client.get('/api/admin/members/roles', headers=self.admin).json(), [{'id': 1, 'name': 'USER'}, {'id': 2, 'name': 'ADMIN'}])
        self.assertEqual(self.client.get('/api/admin/members?q=USER', headers=self.admin).json()['total'], 1)

    def test_no_anonymous_or_public_role_access(self):
        self.assertEqual(self.client.get('/api/admin/members').status_code, 401)
        user = security.create_access_token({'sub': '2', 'role': 'admin'})
        self.assertEqual(self.client.get('/api/admin/members', headers=self.headers(user)).status_code, 403)
        self.assertEqual(self.client.get('/api/admin/members/roles', headers=self.headers(user)).status_code, 403)

    def test_database_filters_offset_and_exact_counts(self):
        result = self.client.get('/api/admin/members?offset=1&limit=1', headers=self.admin).json()
        self.assertEqual([row['id'] for row in result['items']], [2])
        self.assertEqual((result['total'], result['admin_count'], result['member_count']), (2, 1, 1))
        self.assertFalse(result['has_more'])
        self.assertEqual(self.client.get('/api/admin/members?role_id=2', headers=self.admin).json()['total'], 1)
        self.sql('UPDATE account SET is_active=0 WHERE id=2')
        self.assertEqual(self.client.get('/api/admin/members?status=locked', headers=self.admin).json()['items'][0]['id'], 2)
        self.assertEqual(self.client.get('/api/admin/members?status=active', headers=self.admin).json()['total'], 1)
        self.assertEqual(self.client.get('/api/admin/members?q=%25', headers=self.admin).json()['total'], 0)

    def test_create_uses_database_role_and_hashed_initial_password(self):
        data = {'email': 'new.member@example.com', 'username': 'New Member', 'password': self.password, 'role_id': 1}
        response = self.client.post('/api/admin/members', json=data, headers=self.admin)
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()['role'], 'USER')
        self.assertNotIn('password', response.text)
        stored = self.sql('SELECT password_hash FROM account WHERE id=:id', {'id': response.json()['id']})[0][0]
        self.assertNotEqual(stored, self.password)
        self.assertTrue(security.verify_password(self.password, stored))
        self.assertEqual(self.client.post('/api/auth/login', json={'email': data['email'], 'password': self.password}).status_code, 200)
        self.assertEqual(self.client.post('/api/admin/members', json=data, headers=self.admin).status_code, 409)
        data.update(email='other@example.com', username='Other', role_id=999)
        self.assertEqual(self.client.post('/api/admin/members', json=data, headers=self.admin).status_code, 422)
        data.update(role_id=1, password='short')
        self.assertEqual(self.client.post('/api/admin/members', json=data, headers=self.admin).status_code, 422)

    def test_lock_unlock_invalidates_old_sessions_permanently(self):
        token = self.client.post('/api/auth/login', json={'email': 'user@example.com', 'password': self.password}).json()['access_token']
        old = self.account()['updated_at']
        locked = self.patch({'is_active': False})
        self.assertEqual(locked.status_code, 200, locked.text)
        self.assertFalse(locked.json()['is_active'])
        self.assertEqual(self.client.get('/api/auth/me', headers=self.headers(token)).status_code, 401)
        self.assertEqual(self.patch({'is_active': True}, timestamp=old).status_code, 409)
        self.assertEqual(self.patch({'is_active': True}).status_code, 200)
        self.assertEqual(self.client.get('/api/auth/me', headers=self.headers(token)).status_code, 401)
        self.assertEqual(self.client.post('/api/auth/login', json={'email': 'user@example.com', 'password': self.password}).status_code, 200)

    def test_role_changes_and_self_protection(self):
        updated = self.patch({'role_id': 2})
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(updated.json()['role'], 'ADMIN')
        self.assertEqual(self.patch({'is_active': False}, identifier=1).status_code, 409)
        self.assertEqual(self.patch({'role_id': 1}, identifier=1).status_code, 409)
        self.assertEqual(self.account(1)['role'], 'ADMIN')

    def test_validation_conflicts_and_temporary_unlock(self):
        self.assertEqual(self.patch({'email': 'admin@example.com'}).status_code, 409)
        self.assertEqual(self.patch({'role_id': 999}).status_code, 422)
        self.assertEqual(self.patch({'is_active': 'false'}).status_code, 422)
        self.assertEqual(self.patch({'token_version': 99}).status_code, 422)
        self.sql("UPDATE account SET locked_until='2099-01-01 00:00:00' WHERE id=2")
        unlocked = self.patch({'is_active': True})
        self.assertEqual(unlocked.status_code, 200, unlocked.text)
        self.assertIsNone(unlocked.json()['locked_until'])

    def test_legacy_null_updated_at_is_preserved_and_updates_are_still_guarded(self):
        self.sql('UPDATE account SET updated_at=NULL WHERE id=2')
        self.assertIsNone(self.account()['updated_at'])
        payload = {'expected_updated_at': None, 'role_id': 2}
        response = self.client.patch('/api/admin/members/2', headers=self.admin, json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNotNone(response.json()['updated_at'])
        self.assertEqual(self.client.patch('/api/admin/members/2', headers=self.admin, json=payload).status_code, 409)
        self.assertEqual(self.client.patch('/api/admin/members/2', headers=self.admin, json={'role_id': 1}).status_code, 422)
