-- Index the Super Admin foreign key used to audit who granted a router trial.
create index if not exists router_subscriptions_trial_granted_by_idx
  on public.router_subscriptions (trial_granted_by)
  where trial_granted_by is not null;
