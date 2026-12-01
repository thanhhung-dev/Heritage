import assert from 'node:assert/strict';
import test from 'node:test';
import { createFolder, renameFolder, deleteFolder, FolderError, createFolderHandler, type FolderStore } from '../server/r2-folders';

function memoryStore() {
  const objects = new Map<string, number>();
  const store: FolderStore = {
    async list(prefix) { return { keys: [...objects].filter(([key]) => key.startsWith(prefix)).map(([key,size]) => ({key,size})), truncated: false }; },
    async put(key) { if (objects.has(key)) throw new FolderError(409,'Conflict'); objects.set(key,0); },
    async remove(key) { objects.delete(key); },
  };
  return { store, objects };
}
const folderError = (status: number) => (error: unknown) => error instanceof FolderError && error.status === status;

test('create, rename and delete affect only the selected empty folder marker', async () => {
  const {store,objects} = memoryStore();
  objects.set('storage/existing/model.glb', 1000);
  assert.equal(await createFolder(store, 'storage/', 'Thư mục thử'), 'storage/Thư mục thử/');
  assert.equal(await renameFolder(store, 'storage/Thư mục thử/', 'Đã đổi tên'), 'storage/Đã đổi tên/');
  assert.equal(objects.has('storage/Thư mục thử/'),false);
  await deleteFolder(store,'storage/Đã đổi tên/');
  assert.deepEqual([...objects], [['storage/existing/model.glb',1000]]);
});
test('bucket root, populated folders, malformed paths and existing destinations are protected', async () => {
  const {store,objects} = memoryStore();
  objects.set('folder/',0);objects.set('folder/document.md',5);objects.set('target/',0);objects.set('empty/',0);
  await assert.rejects(deleteFolder(store,''),folderError(400));
  await assert.rejects(renameFolder(store,'folder/','renamed'),folderError(409));
  await assert.rejects(deleteFolder(store,'folder/'),folderError(409));
  await assert.rejects(createFolder(store,'','folder'),folderError(409));
  await assert.rejects(renameFolder(store,'empty/','target'),folderError(409));
  for(const name of ['../bad','a/b','..',' name','bad\nname']) await assert.rejects(createFolder(store,'',name),folderError(400));
  await assert.rejects(deleteFolder(store,'../'),folderError(400));
  await assert.rejects(deleteFolder(store,'folder/document.md'),folderError(400));
  objects.set('payload/',9);
  await assert.rejects(deleteFolder(store,'payload/'),folderError(409));
  const truncated: FolderStore = { ...store, list: async () => ({keys:[{key:'empty/',size:0}],truncated:true}) };
  await assert.rejects(deleteFolder(truncated,'empty/'),folderError(409));
  assert.equal(objects.get('folder/document.md'),5);
});
test('failed rename rolls back its empty destination and preserves source', async () => {
  const {store,objects} = memoryStore();objects.set('original/',0);
  const remove = store.remove;
  store.remove = async key => { if(key==='original/')throw new Error('Denied');await remove(key); };
  await assert.rejects(renameFolder(store,'original/','destination'));
  assert.deepEqual([...objects],[['original/',0]]);
});
test('folder API verifies both session and workspace-specific manage permission', async () => {
  const {store} = memoryStore();let calls=0;
  const admin={legacy:false,user:{account_id:'1',email:'admin@example.com',username:'Admin',role:'ADMIN',permissions:['admin.access','knowledge.read','storage.read','storage.manage']}};
  const handler=createFolderHandler({verify:async()=>admin,execute:async(_space,_signal,action)=>{calls++;return action(store);}});
  const request=(space:string,auth=true)=>new Request('http://localhost/api/admin/r2/folders',{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer token'}:{})},body:JSON.stringify({space,parent:'',name:'test'})});
  assert.equal((await handler(request('knowledge',false))).status,401);
  assert.equal((await handler(request('heritage'))).status,403);
  assert.equal(calls,0);
  const readonly=createFolderHandler({verify:async()=>({...admin,user:{...admin.user,permissions:['admin.access','knowledge.read','storage.read']}}),execute:async(_space,_signal,action)=>{calls++;return action(store);}});
  assert.equal((await readonly(request('knowledge'))).status,403);
  assert.equal(calls,0);
  assert.equal((await handler(request('knowledge'))).status,201);
  assert.equal(calls,1);
});
