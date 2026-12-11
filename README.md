# Buea Insider — Consent-Based Demo

A small Node.js project demonstrating a fictional news-style landing page and an explicit opt-in IP-sharing interaction.

## What it does
- Serves a responsive fictional news-style page.
- Shows a clear disclosure before any submission.
- Sends the visitor's public IP address and consent timestamp only after they tick the checkbox and press **AGREE & CONTINUE**.
- Does not request GPS permission or collect precise location.

## Requirements
- Node.js 18 or newer
- npm (bundled with Node.js)

## Run locally
```bash
npm start
```
Open http://localhost:3000

## Data and privacy
Submissions are appended to `submissions.jsonl` in the project directory. This file is created only after a consented submission. IP addresses are personal data; use this demo only with informed consent, restrict access to stored records, and delete records when they are no longer needed. Render's local filesystem may be ephemeral, so do not rely on it for permanent storage.

## Deploy
The project can be deployed as a Node web service with:
- Build command: `npm install`
- Start command: `npm start`
- Runtime: Node

Keep the disclosure visible if you host a public version. Do not present the fictional headline as a real event.
"# buea-insider" 
