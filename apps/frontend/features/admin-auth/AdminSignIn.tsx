"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import authLogo from "@/access/icons/auth-logo.svg";
import { adminLoginMessage, requestAdminLogin } from './admin-login';
import { saveAdminSession } from "./admin-session";
import { adminReturnPath } from "./redirect";
import { adminLandingPath } from './landing';
import styles from "./admin-sign-in.module.css";
import { AdminIcon } from '@/features/admin/AdminIcon';

export function AdminSignIn() {
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState(params.get("logout") === "unconfirmed" ? "Your local session was cleared, but the server could not confirm sign out." : "");
  const [submitting, setSubmitting] = useState(false);
  const [language,setLanguage]=useState<'en'|'vi'>('en');
  const vi=language==='vi';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) { setError("Enter a valid email address."); return; }
    if (!password) { setError("Enter your password."); return; }
    setError("");
    setSubmitting(true);
    try {
      const result = await requestAdminLogin(cleanEmail, password);
      if (!saveAdminSession(result, remember)) { setError("This account does not have administrator access."); return; }
      const destination = params.get('next')
        ? adminReturnPath(params.get('next'))
        : adminLandingPath(result && typeof result === 'object' && 'user' in result ? result.user : null);
      // Start the authenticated workspace with a fresh document and its stylesheets.
      window.location.replace(destination);
    } catch (failure) {
      setError(adminLoginMessage(failure, language));
    } finally { setSubmitting(false); }
  }

  return (
    <main className={styles.screen} lang={language}>
      <aside className={styles.visual}>
        <div className={styles.visualLabel}><AdminIcon name="heritage" size={22} />HERITAGE WORKSPACE</div>
        <div className={styles.visualCopy}>
          <span className={styles.visualEyebrow}>{vi ? 'KHÔNG GIAN QUẢN TRỊ DI SẢN' : 'A WORKSPACE FOR CULTURAL HERITAGE'}</span>
          <h2>{vi ? 'Gìn giữ tri thức. Kết nối di sản.' : 'Preserve knowledge. Connect heritage.'}</h2>
          <p>{vi ? 'Quản lý tài liệu, phối hợp kiểm duyệt và xây dựng trải nghiệm di sản trong một không gian.' : 'Bring your documents, review workflows, and heritage experiences together in one place.'}</p>
          <div className={styles.visualFeatures}>
            <span><AdminIcon name="folder" size={17} />{vi ? 'Thư viện tri thức' : 'Knowledge library'}</span>
            <span><AdminIcon name="review" size={17} />{vi ? 'Quy trình kiểm duyệt' : 'Review workflows'}</span>
            <span><AdminIcon name="heritage" size={17} />{vi ? 'Trải nghiệm di sản' : 'Heritage experiences'}</span>
          </div>
        </div>
        <div className={styles.visualFooter}><AdminIcon name="roles" size={16} />{vi ? 'Dành cho tài khoản được cấp quyền quản trị' : 'For authorized workspace administrators'}</div>
      </aside>
      <section className={styles.panel} aria-labelledby="admin-heading">
        <div className={styles.languages} aria-label="Language"><button type="button" aria-pressed={!vi} onClick={()=>setLanguage('en')}>EN</button><span aria-hidden="true">|</span><button type="button" aria-pressed={vi} onClick={()=>setLanguage('vi')}>VI</button></div>
        <div className={styles.content}>
          <div className={styles.brandRow}>
            <span className={styles.brand}><Image src={authLogo} alt="Heritage" width={103} height={20} /></span>
            <span className={styles.dashboard}>ADMIN DASHBOARD</span>
          </div>
          <h1 id="admin-heading">{vi?'Chào mừng đến với Heritage Admin':'Welcome to Heritage Admin'}</h1>
          <p className={styles.subtitle}>{vi?'Đăng nhập để quản lý tri thức và trải nghiệm di sản.':'Sign in to manage heritage knowledge and experiences.'}</p>
          <form onSubmit={submit} noValidate className={styles.form}>
            <div className={styles.field}><label htmlFor="admin-email">Email</label>
            <input id="admin-email" type="email" autoComplete="username" placeholder="admin@example.com" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} required /></div>
            <div className={styles.field}><label htmlFor="admin-password">{vi?'Mật khẩu':'Password'}</label>
            <div className={styles.password}>
              <input id="admin-password" type={visible ? "text" : "password"} autoComplete="current-password" placeholder={vi?'Nhập mật khẩu':'Enter your password'} maxLength={1024} value={password} onChange={e => setPassword(e.target.value)} required />
              <button type="button" className={styles.eye} onClick={() => setVisible(!visible)} aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible}><AdminIcon name={visible ? 'eye-off' : 'eye'} size={18} /></button>
            </div></div>
            <div className={styles.options}><label><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />{vi?'Ghi nhớ đăng nhập':'Remember me'}</label><Link href="/forgot-password" className={styles.unavailable}>{vi?'Quên mật khẩu?':'Forgot password?'}</Link></div>
            {error && <p className={styles.error} role="alert">{error}</p>}
            <button className={styles.submit} type="submit" disabled={submitting}>{submitting ? (vi?'Đang đăng nhập…':'Signing in…') : (vi?'Đăng nhập':'Sign in')}</button>
          </form>
          <div className={styles.contact}><p>{vi?'Bạn cần tài khoản quản trị?':'Need an admin account?'}</p><p>{vi?'Liên hệ quản trị viên để được cấp quyền.':'Contact your administrator for access.'}</p></div>
        </div>
      </section>
    </main>
  );
}
