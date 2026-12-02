"""Setup mail uses configured SMTP and never logs links or reports a fake delivery."""
import html
import logging
import smtplib
import ssl
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from apps.backend.core.email import get_email_service

log = logging.getLogger(__name__)


def send_member_setup_email(email: str, link: str, full_name: str) -> bool:
    try:
        service = get_email_service()
    except RuntimeError:
        return False
    if not service.enabled or service.config is None:
        return False
    config = service.config
    message = MIMEMultipart('alternative')
    message['Subject'] = 'Set up your Heritage account'
    message['From'] = f'{config.sender_name} <{config.sender_email}>'
    message['To'] = email
    message.attach(MIMEText(f'Hello {full_name},\n\nSet your Heritage password using this single-use link:\n{link}\n\nThis link expires in 24 hours. If you did not expect this invitation, ignore it.', 'plain', 'utf-8'))
    message.attach(MIMEText(f'<p>Hello {html.escape(full_name)},</p><p>Your Heritage account is ready.</p><p><a href="{html.escape(link, quote=True)}">Set your password</a></p><p>This single-use link expires in 24 hours.</p>', 'html', 'utf-8'))
    try:
        with smtplib.SMTP(config.smtp_host, config.smtp_port, timeout=15) as server:
            if config.use_tls:
                server.starttls(context=ssl.create_default_context())
            server.login(config.smtp_user, config.smtp_password)
            server.send_message(message)
        return True
    except (OSError, smtplib.SMTPException):
        log.warning('Member setup email delivery failed; an administrator can retry.')
        return False
