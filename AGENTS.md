# Aria Sales & Demo Teammate — Agent Workspace Guide

This repository combines three tightly coordinated layers for autonomous Microsoft Teams sales & product demonstrations:

1. **Microsoft Foundry Hosted Agent (`agents/aria-sales-teammate/`)** — Built with the **Microsoft Agent Framework (`agent_framework` + `ResponsesHostServer` protocol `2.0.0`)**, exposing OpenAI Responses protocol (`:8088/responses`) and read/draft tools for Surface Laptop Copilot+ PC fleet configuration, Computer Use step planning, and live Salesforce Lead-to-Quote MCP CRM lookups and non-mutating drafts (out-of-band human confirmation in the Studio commits approved records).
2. **Teams Dual-Stream Avatar, Native Screen Share & Computer Use Host (`integrations/rtbot/`)** — Deployed onto the Windows media host, streaming D-ID V4 Expressive video + WebRTC-synchronized `Track.Kind.Audio` into Aria's native Teams camera socket (`MainVideoSocket`), presenting 1280×720 headless Edge CDP Computer Use surfaces on a separate native Teams screen share via Azure Communication Services (`AcsScreenShareBridge`), and dispatching Work IQ-enriched inline-screenshot HTML recap emails.
3. **Operator & Audience Studio (`src/`, `server/`)** — React + Tailwind + Radix + GSAP console with loopback security, Grounded Q&A citation verification, `.pptx` deck ingestion, `.docx` + `.md` summary export, and live Foundry/Salesforce/Teams orchestration.

If you are in VS Code, read the vscode-microsoft-foundry skill first.
