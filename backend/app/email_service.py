import logging
import os
import smtplib
from email.message import EmailMessage

logger = logging.getLogger(__name__)


def _smtp_configured() -> bool:
    return bool(
        os.getenv("SMTP_HOST")
        and os.getenv("SMTP_USER")
        and os.getenv("SMTP_PASSWORD")
    )


def _send_email(to_email: str, subject: str, body: str) -> None:
    if not _smtp_configured():
        if os.getenv("PASSWORD_RESET_DEV_LOG", "false").lower() == "true":
            logger.warning(
                "[DEV EMAIL] To: %s | Subject: %s\n%s", to_email, subject, body
            )
        else:
            logger.error("SMTP is not configured; email to %s was not sent.", to_email)
        return

    host = os.environ["SMTP_HOST"]
    port = int(os.getenv("SMTP_PORT", "587"))
    user = os.environ["SMTP_USER"]
    password = os.environ["SMTP_PASSWORD"]
    from_addr = os.getenv("SMTP_FROM") or user

    msg = EmailMessage()
    msg["From"] = from_addr
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body)

    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=15) as server:
            server.login(user, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=15) as server:
            server.starttls()
            server.login(user, password)
            server.send_message(msg)


def send_password_reset_email(
    to_email: str, reset_url: str, expire_minutes: int = 30
) -> None:
    subject = "Reset your BrainSpace AI password"
    body = (
        "We received a request to reset your BrainSpace AI password.\n\n"
        f"Reset link (valid for {expire_minutes} minutes, single use):\n"
        f"{reset_url}\n\n"
        "If you did not request this, you can safely ignore this email."
    )
    _send_email(to_email, subject, body)


def send_password_changed_email(to_email: str) -> None:
    subject = "Your BrainSpace AI password was changed"
    body = (
        "Your BrainSpace AI password was just updated and all previous sessions "
        "were signed out.\n\n"
        "If you did not make this change, reset your password immediately."
    )
    _send_email(to_email, subject, body)
