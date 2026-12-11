CREATE INDEX ovf_platform_recent_assignments
    ON ovf.platform_record (tenant_id, (payload->>'assignee_user_id'), updated_at DESC, key)
    WHERE kind = 'activity' AND payload->>'kind' = 'assignment';

CREATE INDEX ovf_outbox_delivered_subscriptions
    ON ovf.outbox_delivery (tenant_id, outbox_id, subscription_id)
    WHERE status = 'delivered';
