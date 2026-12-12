# GrowthOS — AI-Powered B2B Prospect Intelligence

**An n8n workflow that uses a local language model to analyse, qualify, prioritise and route B2B prospects.**

GrowthOS combines LLM-based analysis with deterministic JavaScript scoring and Google Sheets workflow automation. Its purpose is to reduce the manual effort involved in reviewing potential customers and preparing evidence-aware next steps for a sales or growth team.

> **Project status: Working MVP / active development.** The workflow has been imported into a local n8n instance and a single-prospect integration run successfully wrote a record to the Research Queue. Public search availability and full-batch behaviour still require further testing. This is not a production-ready CRM or autonomous outreach platform.

## The problem

Sales and growth teams often spend time reviewing prospect spreadsheets, researching companies, identifying potential pain points and buying signals, evaluating ICP fit, assessing BANT, and deciding which prospects to approach first.

GrowthOS automates parts of this initial analysis so a human can focus attention on the most promising or uncertain opportunities.

## What it does

1. **Reads prospect data** from the `Imase` tab in Google Sheets. The input tab is read-only.
2. **Normalises prospect records** and checks required fields, duplicate company names and previously processed prospects.
3. **Attempts public search** using a company-and-country query through DuckDuckGo's HTML endpoint.
4. **Analyses each prospect** using Qwen 3.5 9B running locally through Ollama. The prompt asks for a company overview, pain points, hypotheses, buying signals, possible solutions, missing information, BANT indicators and a suggested next action.
5. **Parses and checks the model response**, including a company/prospect-key consistency check and basic evidence-traceability checks.
6. **Calculates deterministic scores** in JavaScript rather than accepting free-form numerical scores from the LLM.
7. **Ranks the processed batch** by weighted priority and routes each prospect into one of two output tabs.
8. **Produces a batch summary** with priority tiers, routing counts, rankings and recurring themes.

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
    DuckDuckGo HTML search attempt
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
     Collect full batch results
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

| Technology | Role in this project |
|---|---|
| n8n 2.x | Workflow orchestration, loops, routing and integrations |
| Ollama | Runs the language model locally and exposes an HTTP API |
| Qwen 3.5 9B | Interprets prospect information and returns structured analysis |
| JavaScript | Input mapping, validation, scoring, ranking and routing |
| Google Sheets | Prospect input and output queues |
| DuckDuckGo HTML search | Experimental, keyless public-search attempt |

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

BANT statuses are represented as confirmed, inferred or unknown. Evidence and keyword checks are implemented as practical heuristics; they are not a substitute for human verification.

### Overall Priority Score

```text
Overall Priority = (ICP Fit × 0.70) + (BANT Readiness × 0.30)
```

Priority tiers:

- **P1:** 80–100
- **P2:** 60–79
- **P3:** below 60

The configured Outreach Review gates also require a minimum ICP score, a minimum overall priority score, successful research, a relevant signal and no unresolved contradictions. Synthetic records and records with missing required fields are routed to the Research Queue.

## Google Sheets tabs

The workflow expects one spreadsheet named/configured by the user, with these tabs:

- **Imase:** source prospect records. Its original headers are preserved and the workflow maps the user's actual headers, including `Job Title`, `Research Evidence` and `Evidence Status`.
- **Research Queue:** prospects requiring additional research, missing information or not meeting the current review gates.
- **Outreach Review:** prospects that pass the configured eligibility gates, with analysis and a draft for a person to review.

The current workflow recognises `verified_facts` as an alias for its `search_result_evidence` output field. In the current DuckDuckGo implementation, these are **search-result snippets, not independently verified facts**. The column name should ideally be renamed to `search_result_evidence` in the spreadsheet for clarity; the workflow can also map the legacy header.

## Safety and data-quality controls

- The `Imase` source tab is read-only.
- Synthetic/sample records are routed to Research Queue.
- Missing required fields are flagged.
- AI responses are parsed and checked before scoring.
- The workflow checks that the AI response refers to the same company and prospect key.
- Scores are calculated by deterministic JavaScript rules.
- Search snippets are distinguished from verified source-page facts.
- `outreach_allowed` is hard-coded to `false`.
- No email-sending node is included. Outreach drafts require human review.

## Setup

### Requirements

- n8n 2.x
- Ollama installed and running
- Qwen 3.5 9B downloaded in Ollama
- A Google account and a Google Sheets spreadsheet
- A Google Sheets OAuth2 credential configured in n8n

### Import and configure

1. Import `GrowthOS_workflow.json` into n8n.
2. Open the **Config** node and enter your own Google Sheets spreadsheet ID.
3. Select your own Google Sheets OAuth2 credential in the five marked Google Sheets / Sheets API nodes.
4. Ensure Ollama is running and the `qwen3.5:9b` model is available.
5. Review the ICP, offer description, sender name and routing thresholds in **Config**.
6. Start with `max_prospects: 1` for a smoke test. Set `max_prospects: 0` to process all eligible rows.
7. Keep `reprocess_existing: false` to skip companies already present in either output tab. Remove test output rows deliberately before re-running those test companies.

The public workflow export must contain a placeholder spreadsheet ID and no personal credential references. Each user must configure their own credentials after import.

## Testing and known limitations

- A single-prospect local integration run successfully wrote a CloudCove demonstration record to Research Queue after the Imase header mappings were corrected.
- The CloudCove record is synthetic and should remain in Research Queue; it is not a real customer or verified company.
- During the test, the DuckDuckGo HTML endpoint returned **HTTP 202**, so the workflow marked research unavailable and routed the prospect to Research Queue. The search endpoint may block automated requests or return inconsistent HTML.
- Search results are snippets only. The current workflow does not fetch and independently verify the underlying source pages.
- BANT and evidence classification use LLM output plus JavaScript keyword/traceability heuristics. They require human review.
- A complete multi-prospect batch run, repeated-run deduplication under varied data, and reliable public research have not yet been established as production-grade.
- Google Sheets is used as a lightweight spreadsheet-based prospect store; no live HubSpot, Salesforce or other CRM integration is included.
- The workflow does not send emails or LinkedIn messages.

## Repository files

- `GrowthOS_workflow.json` — sanitised n8n workflow export.
- `README.md` — project overview, architecture, setup and limitations.
- `growthos_logic_test.js` — static and mocked logic tests supplied with the workflow.

## Future improvements

- Replace the experimental HTML search endpoint with a more reliable, permitted research provider.
- Retrieve and inspect source pages, preserving claim-to-source evidence.
- Improve company identity and duplicate matching using company domain plus country.
- Test larger batches and add stronger retry, error recovery and run-level reporting.
- Add a genuine CRM integration and feedback loop from sales outcomes.
- Add campaign experimentation and funnel-performance analytics.

---

Built as a practical project exploring AI-native growth operations, local LLM integration and workflow automation.
