-- Organisation deletion cascades to roles before nested templates and event work.
-- Check references after the entire transaction has finished cascading.
ALTER TABLE template_items ALTER CONSTRAINT template_items_org_role_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE assignments ALTER CONSTRAINT assignments_org_role_fkey DEFERRABLE INITIALLY DEFERRED;
