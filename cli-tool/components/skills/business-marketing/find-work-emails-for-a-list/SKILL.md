---
name: find-work-emails-for-a-list
description: Find the verified work emails of a whole list of people (a lead list, a CSV or spreadsheet, a CRM export, LinkedIn profile links) or check a list of email addresses before sending, using the PeopleSearch.im MCP server. Use when the user has more than a few people or addresses to look up, or asks for a lead list with emails.
---

# Find work emails for a list

This skill works through a list with the PeopleSearch.im MCP server, whose tools take a whole list in one call: never look people up one call at a time.

## Setup (once)

The tools come from the PeopleSearch.im MCP server at `https://peoplesearch.im/api/mcp` (streamable HTTP, OAuth sign-in, or an API key `sk_sift_...` as a Bearer token from https://peoplesearch.im/developers).

- Claude: Settings > Connectors > Add custom connector, paste the URL above.
- ChatGPT: install the PeopleSearch.im app from ChatGPT's app directory.
- Claude Code: `claude mcp add --transport http peoplesearch https://peoplesearch.im/api/mcp`
- Any other MCP client: add the URL above as a remote server.

If the tools `find_work_emails`, `verify_emails`, `people_search` and `find_people` are not available, tell the user how to connect the server as above and stop.

## A list of people to work emails

1. Read the list from what the user pasted or from the file they named (CSV, TSV, a spreadsheet export). Each person needs a first name, a last name and a company, or a LinkedIn profile URL. A company website such as acme.com matches best; a company name also works. Skip a header row.
2. Call `find_work_emails` with up to 25 people in `people`, each as `{first_name, last_name, company_or_domain}` or `{linkedin_url}`. Split a longer list into calls of 25, in order.
3. Each email found costs 2 PeopleSearch.im credits (3 from a LinkedIn URL); a person with no email found costs nothing. For a list over about 100 people, call `check_credits` first and tell the user what the list may cost.
4. Collect every answer. When the list came from a file, write the results next to it as a new CSV with the user's columns plus `email`, `confidence` and `linkedin_url`, rows in their original order. Otherwise show one table.
5. Say how many emails were found, and list the people with no email found and why.

## A list of addresses to check

Call `verify_emails` with up to 50 addresses per call. Report each address's `verdict` (deliverable, undeliverable, risky, unknown) and, when asked to clean a list, write the deliverable ones to a new file.

## Finding the people first

When the user describes people rather than naming them ("Heads of Sales at fintechs in London"), run `people_search` (free) to show how many match, agree on a number, then call `find_people` with the same filters, a `count` and `include_email: true`.

## Accounts and credits

The first paid call asks the user to sign in to PeopleSearch.im and approve the connection. New accounts get free credits; more come in one-time packs with no subscription (https://peoplesearch.im/pricing). Only contact people you may lawfully contact. Anyone can remove their profile at https://peoplesearch.im/opt-out, and removed people are never looked up.
