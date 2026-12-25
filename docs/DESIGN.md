# Streamcart Flash Sale Infrastructure Design — Software Design Document

| | |
|---|---|
| **Status** | Documents the current system |
| **Last updated** | 2026-08-22 |

## 1. Introduction & Overview

StreamCart is a flash-sale marketplace used by 800,000 customers each month through React, iOS, and Android applications. Four scheduled sales per month generate a large share of revenue in their first fifteen minutes. A slow or unavailable checkout immediately produces abandoned carts, overselling risk, and customer-support work. The current infrastructure was assembled two years ago when traffic was much smaller and has not been converted into repeatable AWS infrastructure. Finance has approved a redesign before the next campaign but expects variable workloads to stop consuming peak-sized compute all month. The six-person engineering team has no dedicated operations engineer, so the design should favor managed services where their cost and behavior are defensible.

**Objective of this document:** describe the system as it runs today — its architecture, data, interfaces and components. The design goal: A brownfield AWS infrastructure redesign for a flash-sale commerce platform. The candidate diagnoses the two-host production footprint and replaces it on the whiteboard with a justified managed architecture. A strong submission delivers secure elastic capacity, sub-800 ms peak latency, tested recovery, and a credible monthly cost model.

## 2. System Architecture

The web and mobile applications resolve a Route 53 A record directly to an Elastic IP on the application host. nginx terminates TLS on that host and forwards requests to a Node.js API running on the same m5.4xlarge EC2 instance in us-east-1a. The API stores sessions in a local Redis process and reads product images from an EBS-mounted directory. A cron callback in the API process reads recipients from PostgreSQL and sends sale emails through synchronous SMTP calls. A second m5.4xlarge EC2 instance in the same availability zone runs self-managed PostgreSQL containing users, products, inventory, orders, and payments. Its nightly pg_dump is written to an EBS volume attached to that database instance. Both hosts are in the default VPC behind one permissive security group, and changes are made manually through the AWS console. Operational visibility consists of local logs and engineers using SSH and htop during sale windows.

> The architecture diagram below is the same system that is pre-drawn (locked) on the whiteboard for this task; this repository contains its implementation.

### 2.1 Architecture Diagram (current system)

```mermaid
flowchart LR
    web_app["React Web App<br/><i>browser clients</i>"]
    mobile_apps["iOS + Android Apps<br/><i>native clients</i>"]
    dns(["Route 53 DNS<br/><i>A record to Elastic IP</i>"])
    nginx_proxy["nginx TLS Proxy<br/><i>API EC2, us-east-1a</i>"]
    api_ec2["Node.js API + Auth<br/><i>m5.4xlarge, us-east-1a</i>"]
    redis_proc["Redis Sessions<br/><i>same API EC2 host</i>"]
    email_cron["Sale Email Cron<br/><i>inside API event loop</i>"]
    pg_ec2[("PostgreSQL on EC2<br/><i>m5.4xlarge, us-east-1a</i>")]
    image_disk["Product Image Disk<br/><i>API instance EBS</i>"]
    backup_ebs["Nightly pg_dump<br/><i>database instance EBS</i>"]
    smtp(["Email Provider<br/><i>synchronous SMTP</i>"])
    web_app --> dns
    mobile_apps --> dns
    dns --> nginx_proxy
    nginx_proxy --> api_ec2
    api_ec2 --> redis_proc
    api_ec2 --> pg_ec2
    api_ec2 --> image_disk
    api_ec2 --> email_cron
    email_cron --> pg_ec2
    email_cron --> smtp
    pg_ec2 --> backup_ebs
```

| Component | Role |
|---|---|
| React Web App | browser clients |
| iOS + Android Apps | native clients |
| Route 53 DNS | A record to Elastic IP |
| nginx TLS Proxy | API EC2, us-east-1a |
| Node.js API + Auth | m5.4xlarge, us-east-1a |
| Redis Sessions | same API EC2 host |
| Sale Email Cron | inside API event loop |
| PostgreSQL on EC2 | m5.4xlarge, us-east-1a |
| Product Image Disk | API instance EBS |
| Nightly pg_dump | database instance EBS |
| Email Provider | synchronous SMTP |

### 2.2 Known Limitations (observed in production)

During each of the last three sales, traffic reached roughly 200 requests per second and the API host reached 100% CPU within four minutes. Page p95 increased from 600 ms to 11 seconds, while 7.4% of checkout requests timed out or returned 5xx responses during the first fifteen minutes. The email run for 248,317 recipients coincided with event-loop lag above three seconds and repeated checkout requests exceeding ten seconds. In a separate sale, the application volume reached 100% usage while writing an image, the process exited, and customers could not use the storefront for forty minutes. A security-group edit left PostgreSQL reachable from the public internet for seventeen minutes before an external researcher reported it. The backup has never been restored, and the current compute and EBS footprint costs about $1,190 every month despite baseline API CPU remaining near 6%.

## 3. Data Design

| Store | Kind | Details |
|---|---|---|
| Redis Sessions | cache | same API EC2 host |
| PostgreSQL on EC2 | database | m5.4xlarge, us-east-1a — tables: `users`, `products`, `inventory`, `orders`, `payments` |
| Product Image Disk | storage | API instance EBS |
| Nightly pg_dump | storage | database instance EBS |

Data-layer implementation: `src/db.ts`, `src/imageStore.ts`, `src/models.ts`, `src/nightlyBackup.ts`, `src/sessionStore.ts`

## 4. Interface Design

External integration points of the current system:

- **Clients** — React Web App, iOS + Android Apps.
- **Route 53 DNS** — A record to Elastic IP.
- **Email Provider** — synchronous SMTP.

## 5. Component Design

| Component | Implementation |
|---|---|
| nginx TLS Proxy | `nginx/nginx.conf` |
| PostgreSQL on EC2 | `src/db.ts`, `src/models.ts` |
| Redis Sessions | `src/sessionStore.ts` |
| Product Image Disk | `src/imageStore.ts` |
| Sale Email Cron | `src/emailCron.ts` |
| Node.js API + Auth | `src/index.ts`, `src/routes.ts` |
| Nightly pg_dump | `src/nightlyBackup.ts` |

## 6. Assumptions, Constraints & Scale

The target must support 12,000 requests per minute within five minutes of a sale opening, which is 200 requests per second with approximately 180 reads and 20 writes. Baseline traffic is only 6 to 9 requests per second, so request-serving and background compute should contract outside sales while retaining enough redundancy for routine failures. Dynamic page p95 must remain below 800 ms at peak, and the design should state a latency budget and capacity assumptions for each request-path tier. The 320 GB relational dataset grows by about 18 GB per month, while the 180 GB image corpus grows by about 12 GB per month and produces 2.4 TB of monthly egress. Automated database recovery points should be retained for 35 days, and order records must remain online for at least 24 months. An availability-zone loss may interrupt writes for no more than 60 seconds, and a restore test must prove that backups are usable. Only the edge or load-balancing tier may accept internet traffic, and all other resources must use explicit private-network and IAM boundaries.

## 7. Glossary

- **Multi-AZ** — A deployment that places redundant resources in separate availability zones so one zone can fail without losing the service.
- **RTO** — Recovery Time Objective, the maximum acceptable time required to restore a service after a failure.
- **RPO** — Recovery Point Objective, the maximum acceptable amount of data that may be lost when recovering.
- **Dead-letter queue** — A queue that isolates messages that could not be processed successfully after the configured retry policy.
- **Target tracking** — An autoscaling policy that adjusts capacity to keep a measured utilization or request metric near a configured target.
