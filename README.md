# GrowthOS — AI-Powered B2B Prospect Intelligence

**An n8n workflow that combines public web search, a locally hosted language model, deterministic scoring and Google Sheets routing to support early-stage B2B prospect research.**

> **Project status: prototype / active development.** GrowthOS has completed local n8n integration runs using Google Sheets and Qwen 3.5 9B through Ollama. The previous DuckDuckGo research integration was blocked by a human-verification challenge. Tavily has now been integrated in the workflow files, but the Tavily request and a complete end-to-end batch still need to be tested in the user's n8n instance. This is not a production CRM, verified lead database or autonomous outreach system.

## The problem

Sales and growth teams spend time reviewing prospect lists, researching companies, identifying possible pain points and buying signals, assessing ideal-customer fit, evaluating BANT and deciding which prospects deserve further attention.

GrowthOS automates parts of this initial review so a person can focus on the strongest or least-understood opportunities.

## What GrowthOS does

1. Reads prospect rows from the `Imase` Google Sheets tab. The source tab is read-only to the workflow.
2. Normalises input fields, checks required information, detects duplicate company names and skips companies already present in either output tab when `reprocess_existing` is `false`.
3. Builds a company-and-country research query, adding the supplied website domain when available.
4. Calls the Tavily Search API and keeps up to five company-matched search results. The workflow uses result titles, URLs, content snippets and available publication dates.
5. Sends supplied prospect data and the research snippets to Qwen 3.5 9B running locally through Ollama.
6. Parses the model's structured JSON response and checks that its prospect key and company name match the original record. It also checks whether cited search evidence overlaps with the selected result snippet.
7. Calculates ICP and BANT scores in JavaScript rather than accepting free-form numerical scores from the LLM.
8. Ranks the batch and routes each prospect to `Research Queue` or `Outreach Review`.
9. Produces a batch summary with routing totals, priority tiers, rankings and recurring queue reasons.

## Architecture

```text
Google Sheets — Imase (read-only)
             |
             v
       Prepare Prospects
             |
             v
    Loop / one prospect at a time
             |
             v
       Build Research Query
             |
             v
       Tavily Search API
  (up to five company-matched snippets)
             |
             v
       Build Qwen prompt
             |
             v
    Ollama API — Qwen 3.5 9B
             |
             v
     Parse response & score
             |
             v
     Rank & route prospects
            / \
           /   \
          v     v
 Research Queue   Outreach Review
           \     /
            v   v
        Batch Summary
```

## Technology

| Technology | Role |
|---|---|
| n8n 2.x | Workflow orchestration, loops, API calls, conditions and routing |
| Tavily Search API | Company research search results and content snippets |
| Ollama | Runs the language model locally and exposes an HTTP API |
| Qwen 3.5 9B | Interprets supplied data and search snippets and returns structured analysis |
| JavaScript | Input mapping, validation, evidence checks, scoring, ranking and routing |
| Google Sheets | Prospect input and review queues |

## Qualification methodology

### ICP Fit Score — 100 points

- Industry alignment: 25
- Employee range: 20
- Geographic fit: 10
- Decision-maker relevance: 10
- Problem/service alignment: 20
- Buying trigger: 15

### BANT Readiness Score — 100 points

- Budget: 25
- Authority: 25
- Need: 25
- Timeline: 25

BANT statuses are represented as `confirmed`, `inferred` or `unknown`. Evidence and keyword checks are practical heuristics, not proof of a prospect's budget, purchasing authority or intent. A job title alone does not confirm purchasing authority.

### Overall Priority Score

```text
Overall Priority = (ICP Fit × 0.70) + (BANT Readiness × 0.30)
```

Priority tiers:

- **P1:** 80–100
- **P2:** 60–79
- **P3:** below 60

The configured `Outreach Review` gates require all applicable conditions, including:

- ICP score of at least 70.
- Overall priority score of at least 60.
- Required input fields, including a job title.
- Successful research with relevant search-result evidence.
- A relevant problem or buying signal.
- No unresolved disqualifying contradictions.
- No synthetic/demo data.

The thresholds are configurable in the `Config` node. They should not be lowered merely to make the `Outreach Review` tab non-empty.

## Google Sheets tabs

- **`Imase`:** source prospect records. The original sheet headers are mapped into internal fields, including `Contact Name`, `Job Title`, `Research Evidence`, `Website` and `Evidence Status`. A person's name and job title remain separate fields.
- **`Research Queue`:** records that need more research, are missing required information, are synthetic/demo records, fail score thresholds or have unavailable/insufficient evidence.
- **`Outreach Review`:** records that pass the configured review-eligibility gates. This is a human review queue, not permission to contact the prospect.

`outreach_allowed` remains `false` and human approval remains pending. No email or LinkedIn sending node is included.

## Research and evidence limitations

- Tavily returns search-result extracts. GrowthOS does **not** independently fetch and verify every underlying source page.
- Search-result snippets can be incomplete, stale, ambiguous or about a similarly named company. The workflow applies a company-name relevance check, but this is not perfect entity resolution.
- Available `published_date` values are source metadata. A publication date alone is not proof of a buying timeline.
- The LLM can still misinterpret snippets. BANT and pain hypotheses require human review.
- Tavily free-tier quotas, request limits and product terms can change. Check the provider dashboard and documentation for current limits.
- Google Sheets is used as a lightweight spreadsheet store; there is no HubSpot, Salesforce or other CRM integration.
- The workflow does not send emails, LinkedIn messages or other outbound communications.

## Setup

### Requirements

- n8n 2.x with HTTP Request, Code, IF, Loop Over Items and Google Sheets nodes available.
- Ollama installed and running.
- The `qwen3.5:9b` model downloaded in Ollama.
- A Google Sheets spreadsheet with `Imase`, `Research Queue` and `Outreach Review` tabs.
- A Google Sheets OAuth2 credential configured in n8n.
- A Tavily API account and API key.

### Import and configure

1. Import `GrowthOS_workflow_personal_tavily.json` for the existing personal spreadsheet, or import `GrowthOS_workflow_public.json` as a sanitised template.
2. In the `Config` node, confirm the spreadsheet ID, tab names, offer description, sender name, ICP and routing thresholds.
3. In the five Google Sheets / Sheets API nodes, select the Google Sheets OAuth2 credential available in your n8n instance if it is not already linked.
4. Open **`Web Search (Tavily)`**. Set `Authentication` to **Generic Credential Type**, `Generic Auth Type` to **Bearer Auth**, and select the saved credential named **`Tavily API – GrowthOS`**. The credential's token field should contain the raw API key; n8n adds the `Bearer` prefix. Do not paste the key into node parameters or workflow JSON.
5. Ensure Ollama is running and the `qwen3.5:9b` model is available at the URL configured in `Config`. If n8n runs inside a container, `127.0.0.1` may refer to the container rather than the host machine; adjust the Ollama URL to a reachable host address.
6. Start with `max_prospects: 1` and test a prospect that is not already in either output sheet. Check that Tavily returns HTTP 200 and a `results` array, then confirm the Build Prompt node shows `research.status: "ok"` and relevant source URLs.
7. After the single-prospect test is successful, set `max_prospects: 0` to process all input rows.
8. Keep `reprocess_existing: false` to avoid duplicate company rows. To rerun a company already present in an output tab, remove its previous output row deliberately or enable reprocessing with care.

The personal workflow file preserves the current spreadsheet ID and existing Google Sheets credential references. It intentionally does not embed a Tavily credential ID, because credential IDs belong to a specific n8n instance. Select the saved Tavily credential in the node after importing. The public workflow contains a placeholder spreadsheet ID and no personal credential references.

## Latest test status

The latest full run before replacing DuckDuckGo with Tavily processed 15 input rows:

| Metric | Result |
|---|---:|
| Processed | 15 |
| AI failures | 0 |
| P1 / P2 / P3 | 0 / 2 / 13 |
| Research Queue | 15 |
| Outreach Review | 0 |
| Research unavailable | 15 |

That run used the DuckDuckGo HTML endpoint. It returned HTTP 202 with a bot-verification challenge rather than search results, so every prospect was routed to `Research Queue`. Tavily has been added to the workflow files, but a successful Tavily response and post-switch routing run have **not yet been verified**. Do not describe Tavily research as working until that test succeeds.

An empty `Outreach Review` tab is expected when no record passes every configured gate. A high ICP or overall score alone is not enough when research is unavailable or the required evidence is missing.

## Repository files and security

- `GrowthOS_workflow_public.json` — sanitised workflow export for GitHub.
- `README.md` — project overview, architecture, setup and current test status.
- `GrowthOS_logic_test.js` — local static / mocked logic tests, if included in the repository.
- `GrowthOS_workflow_personal_tavily.json` — personal workflow export; **keep private and do not commit to GitHub**.

Never commit API keys, credential exports, personal spreadsheet IDs, OAuth client secrets, tokens, private prospect rows or execution data. Store Tavily and Google credentials in n8n's credential manager. Before pushing, review `git status` and stage only the public workflow, README and intended test files.

## Future improvements

- Add controlled source-page fetching for high-priority evidence, with source URLs and claim-level provenance.
- Improve company entity resolution using domains, country and alternate brand names.
- Add caching and careful handling of provider rate limits / quota errors.
- Expand repeatable mocked tests for Tavily response parsing, source matching, error paths and routing.
- Test larger batches and repeated-run deduplication.
- Add a genuine CRM integration and a feedback loop from sales outcomes.
- Add campaign experimentation and funnel-performance analytics.

---

Built as a practical project exploring AI-assisted prospect research, local LLM integration and workflow automation.
