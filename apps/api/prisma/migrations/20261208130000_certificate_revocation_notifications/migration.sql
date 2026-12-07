-- Learners are now told when an admin revokes or restores their certificate.
ALTER TYPE "NotificationEvent" ADD VALUE 'CERTIFICATE_REVOKED';
ALTER TYPE "NotificationEvent" ADD VALUE 'CERTIFICATE_RESTORED';
