-- Apply as owner after 0004 on the dedicated application/test database.
GRANT SELECT,INSERT,UPDATE ON sync_targets,sync_jobs,publication_events,event_outbox,notifications,provider_budgets TO struchkai_app;
GRANT SELECT,INSERT,DELETE ON sync_subscriptions TO struchkai_app;
