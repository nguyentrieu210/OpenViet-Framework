forbid(principal, action, resource)
when { context.actor_tenant != context.resource_tenant };

permit(principal, action, resource)
when {
  context.roles.contains("admin") &&
  ["list", "read", "create", "update", "submit", "cancel", "audit", "workflow", "outbox", "manage_schema"].contains(context.action_name)
};

permit(principal, action, resource)
when {
  context.roles.contains("viewer") &&
  ["list", "read"].contains(context.action_name)
};

permit(principal, action, resource)
when {
  context.roles.contains("editor") &&
  ["list", "read", "create", "update", "audit", "workflow"].contains(context.action_name)
};

permit(principal, action, resource)
when {
  context.roles.contains("approver") &&
  ["list", "read", "submit", "cancel", "audit", "workflow"].contains(context.action_name)
};
