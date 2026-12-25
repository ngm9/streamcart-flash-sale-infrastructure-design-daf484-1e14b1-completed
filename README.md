# Streamcart Flash Sale Infrastructure Design

The web and mobile applications resolve a Route 53 A record directly to an Elastic IP on the application host. nginx terminates TLS on that host and forwards requests to a Node.js API running on the same m5.4xlarge EC2 instance in us-east-1a.

This repository is the TypeScript implementation of that system.

## Helpful Tips

- Read `docs/DESIGN.md` — the design document — for the full background on this task.
- Review the source code below to see exactly how the current system works.
- On the Utkrusht whiteboard for this task, the current system is already drawn and locked for reference — draw your redesigned architecture in the same Infrastructure Design area.
- You're welcome to update `docs/DESIGN.md` or add your own files to this repository to capture your design notes as you work.

## Objectives
Please commit an updated DESIGN.md capturing your rationale, decisions and assumptions. Also update the excalidraw diagram to show the changes you propose. You are tasked with the following changes:
- Design AWS infrastructure that survives the flash-sale peak of 200 requests per second.
- Keep email processing from blocking or losing orders when volume spikes.
- Estimate capacity and monthly cost from the given numbers, stating assumptions.
- Plan for availability-zone loss, database restoration, duplicate messages, and full queues.
- Complete the resource, network, scaling, cost, and failure sections with justified choices.

## What's in this repository

- `docs/DESIGN.md` — the design document
- The current implementation, organized as a standard TypeScript/Node project:
  - nginx TLS Proxy — `nginx/nginx.conf`
  - PostgreSQL on EC2 — `src/db.ts`, `src/models.ts`
  - Redis Sessions — `src/sessionStore.ts`
  - Product Image Disk — `src/imageStore.ts`
  - Sale Email Cron — `src/emailCron.ts`
  - Node.js API + Auth — `src/index.ts`, `src/routes.ts`
  - Nightly pg_dump — `src/nightlyBackup.ts`
