-- Org admins are now told when GRS Learning changes their seat count.
ALTER TYPE "NotificationEvent" ADD VALUE 'ORG_SEATS_CHANGED';
