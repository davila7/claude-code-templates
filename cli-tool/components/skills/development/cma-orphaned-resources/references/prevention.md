# Keeping a Claude Managed Agents account clean

An audit removes what has already piled up. These practices stop it from
piling up again. Each one is a cloud-provider practice mapped to Claude Managed
Agents (CMA).

| Cloud practice | In CMA |
|----------------|--------|
| Label at creation | Set `metadata` on agents, environments, sessions and vaults |
| Enforce labels with policy | No known equivalent: enforce in your own code or CI |
| Infrastructure as code | Terraform, or `ant apply` with a lock file |
| Create once, reuse | Persist agent and environment ids; do not create per run |
| Decommission with the workload | Archive and delete in the same run that created |
| Separate accounts for experiments | A separate workspace |
| Periodic audits | Run this skill on a schedule |

## Label at creation

AWS Well-Architected COST04-BP01 asks you to track resources over their
lifetime. In CMA that means setting `metadata` when you create an agent, an
environment, a session or a vault. Suggested keys:

| Key | Value |
|-----|-------|
| `project` | The project or repository the resource belongs to |
| `purpose` | Why it exists: `tutorial`, `ci`, `production` |
| `owner` | A team or a role. Not a person's name or email |
| `expires` | An ISO date (`2027-01-31`) after which it can go |

```python
agent = client.beta.agents.create(
    name="contracts-reviewer",
    model="claude-opus-5-5",
    system="...",
    metadata={"project": "contracts", "purpose": "tutorial", "owner": "platform-team", "expires": "2027-01-31"},
)
```

`expires` is a convention: nothing is removed when the date passes. The audit
reports resources whose date is in the past.

Files have no `metadata`. Delete a file in the same run that uploaded it, or
keep its id somewhere you will find it again.

## Enforce labels

AWS has tag policies and Azure has Policy with the `deny` effect, which refuse
an unlabelled resource. CMA has no known equivalent. Enforce the rule where
resources are created: one helper function that every script calls and that
refuses to create without the required keys, or a CI check that fails when a
`create(` call has no `metadata`.

## Define agents and environments as code

Describe agents and environments in files and let a tool reconcile them:

- Terraform (or OpenTofu) with the Anthropic provider. A rerun updates the same
  resource, and `destroy` removes everything the configuration created.
- `ant apply` with version-controlled definition files and a lock file that
  records the ids, so a rerun updates the existing resource.

Both replace the pattern that creates most duplicates: a script that calls
`agents.create()` every time it runs. Sessions are not defined this way; they
are created at run time and need their own cleanup.

## Create once, reuse ids

Creating an environment and an agent is setup, not a step of every run. Create
them once, store the ids (a lock file, a config value, a deployment variable)
and reference `agent.id` and `agent.version` when you start a session.

## Clean up in the same run

What a run creates only for itself, it removes before it ends:

```python
def cleanup(*steps):
    """Run every step even if one fails, so a refused call does not leave the rest behind."""
    for step in steps:
        try:
            step()
        except Exception as exc:
            print(f"cleanup step failed: {type(exc).__name__}")

try:
    ...  # run the session, and wait until it is idle or terminated
finally:
    cleanup(
        lambda: client.beta.sessions.archive(session.id),
        lambda: client.beta.files.delete(uploaded.id),
        # only for resources this run created and nothing else uses:
        lambda: client.beta.agents.archive(agent.id),
        lambda: client.beta.environments.delete(environment.id),
    )
```

Archive a session once its turn is over: whether the API accepts archiving a
session that is still running was not verified.

Agents can be archived but not deleted. Deleting an environment or a file is
irreversible.

## Isolate experiments

Run tutorials, demos and experiments in a separate workspace with its own API
key. Leftovers then never mix with production resources, and an audit of the
experiments workspace can be more aggressive.

## Audit on a schedule

In AWS's model, decommissioning is triggered by periodic audits. Preventive
rules do not fix what already exists, and they miss what was created outside
them. Run this audit on a schedule (monthly is a reasonable start) and after
any burst of experiments.

## Sources

Cloud terminology and practices:

- AWS Well-Architected, COST04-BP01 Track resources over their lifetime: https://docs.aws.amazon.com/wellarchitected/latest/framework/cost_decomissioning_resources_track.html
- AWS Well-Architected, COST04-BP03 Decommission resources: https://docs.aws.amazon.com/wellarchitected/latest/framework/cost_decomissioning_resources_decommission.html
- AWS Organizations tag policies: https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_tag-policies.html
- Azure Advisor cost optimization workbook: https://learn.microsoft.com/azure/advisor/advisor-cost-optimization-workbook
- Azure orphan resources: https://techcommunity.microsoft.com/blog/fasttrackforazureblog/azure-orphan-resources/3492198
- Google Cloud unattended project recommender: https://docs.cloud.google.com/recommender/docs/unattended-project-recommender
- Google Cloud idle resource recommendations: https://docs.cloud.google.com/compute/docs/viewing-and-applying-idle-resources-recommendations

Claude Managed Agents: https://platform.claude.com/docs/en/managed-agents/overview
