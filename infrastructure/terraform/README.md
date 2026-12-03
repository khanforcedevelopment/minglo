# Terraform (scaffold)

Infrastructure as Code lives here. **Nothing in this folder has been applied**,
and nothing should be applied without written owner approval (no purchases, no
production infrastructure during Phase 1).

Planned layout (Phase 19):

```
terraform/
  modules/
    cloudflare/       # DNS, CDN, WAF rules, R2 media bucket
    container-app/    # stateless service (api, realtime, worker) on managed container hosting
    redis/            # managed Redis
  envs/
    staging/
    production/
```

The database is Supabase managed PostgreSQL (provisioned via Supabase, referenced here
only through secrets). See `DEPLOYMENT.md` and `COST_ESTIMATION.md`.
