# Security policy

## Supported versions

Only the latest commit on `main` is supported. Fixes land there; there are no backports to older tags.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use GitHub private vulnerability reporting on [Draxo-io/kogno](https://github.com/Draxo-io/kogno): open the **Security** tab, choose **Report a vulnerability**, and describe the issue. Include what you found, how to reproduce it, the affected version or commit, and the impact you see.

## What to expect

- We acknowledge a report within 5 business days.
- We will tell you whether we consider it a vulnerability and keep you updated on the fix.
- We will credit you in the advisory if you want to be credited.

Please give us a reasonable time to fix the issue before disclosing it publicly.

## Scope

In scope: the code in this repository, including the app, the MCP server and the Docker setup.

Out of scope: self-hosted instances. Their owners run, configure and secure them (secrets, reverse proxy, backups, who can sign in). If you find a misconfiguration on someone else's instance, report it to its owner. Issues in third-party dependencies are better reported upstream, though we are glad to hear about them if they affect Kogno specifically.
