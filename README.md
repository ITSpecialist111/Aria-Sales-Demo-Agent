# Aria: Autonomous AI Sales, Live Product Demo & Coaching Teammate for Microsoft Teams

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> **Independent open-source project.** This is not a Microsoft or Salesforce product. It is not affiliated with, endorsed by, sponsored by or supported by Microsoft Corporation or Salesforce, Inc. See the [Disclaimer](#disclaimer).

**A Microsoft Teams video teammate that demonstrates live products, listens, visualizes CRM data, coaches reps, and follows through.**

Aria joins Microsoft Teams meetings as a named participant with her **own native 720p participant camera stream** (lip-synced **D-ID V4 Expressive** avatar locked 1:1 with WebRTC audio and **Microsoft MAI-Voice-2.1-Flash** expressive speech), presents live interactive websites, decks, and dashboards on a **separate native Microsoft Teams screen share** via Azure Communication Services (`AcsScreenShareBridge`), sees participants on their live Teams webcams (`look_at`), orchestrates **Microsoft Foundry Agent Framework (`ResponsesHostServer` 2.0.0)** + **Salesforce / Copilotforce MCP** + **Microsoft Work IQ**, and enforces hardware-isolated **Guest DLP** boundaries whenever an external attendee joins.

Builds upon [Aria Realtime Teams Facilitator](https://github.com/ITSpecialist111/Aria-Realtime-Teams-Facilitator) while keeping the upstream facilitator repository untouched.

![Aria Dual-Stream Microsoft Teams Presence — Live D-ID V4 Expressive Avatar + Separate Native Surface Screen Share](./docs/screenshots/00-aria-teams-dual-stream-hero.png)

---

## Live Avatar & Shared Screen Gallery

| Native Teams Camera Avatar (Speaking) | Native Teams Camera Avatar (Active Listening & `look_at` Vision) |
| :---: | :---: |
| ![Aria Live D-ID Avatar Speaking](./docs/screenshots/01b-aria-live-did-avatar-speaking.png) | ![Aria Live D-ID Avatar Listening](./docs/screenshots/01-aria-live-did-avatar-tile.png) |
| **D-ID V4 Expressive Echo** in Aria's dedicated `MainVideoSocket` camera tile, locked 1:1 via WebRTC `Track.Kind.Audio` (`en-GB-Emily:MAI-Voice-2.1-Flash`, `style=excited`). | **Full-frame 720p camera presence** while actively listening, answering *"can you see me?"* via `look_at(source: "camera")`, and co-piloting the call. |

| Mode 1: Real Live `www.microsoft.com` Surface Screen Share | Mode 1 Showstopper: Split-Fleet Rebuild & Optical Telestrator |
| :---: | :---: |
| ![Aria Live Microsoft Surface Screen Share](./docs/screenshots/02-aria-live-microsoft-surface-screenshare.jpg) | ![Aria Split-Fleet Rebuild and Telestrator](./docs/screenshots/06-aria-split-fleet-telestrator.jpg) |
| **Separate native Teams screen share (`AcsScreenShareBridge`)** browsing `https://www.microsoft.com/en-gb/surface` (`85%` desktop fit, cookie banners dismissed, live `zoom_out` / `zoom_in`, `restricted=false`). | **Autonomous 3-lane CFO Capex + x64 Kernel Split-Fleet Rebuild** (`#aria-telestrator` `1.32×` optical zoom + `$7,929` capex buffer). |

| Mode 2: Copilotforce 56-Tool Pipeline & Contact 360 Swarm | Mode 3: Buyer Roleplay & 5-Axis Sales Coaching Scorecard |
| :---: | :---: |
| ![Aria Copilotforce Swarm Stage](./docs/screenshots/04-aria-copilotforce-swarm-stage.jpg) | ![Aria Roleplay and Sales Coaching Stage](./docs/screenshots/05-aria-roleplay-coaching-stage.jpg) |
| **Live Salesforce Lead-to-Quote MCP Swarm** (`$26.33M` synthetic showcase pipeline across `36` deals) with Opportunity & Contact stage-and-commit governance. | **Dual-purpose Buyer Roleplay Simulator & Coaching Scorecard** with real/fictitious call playback and Product Mastery Gap Matrix. |

| Operator & Audience Quantum-Dot Studio (with D-ID Presence) | 3D Spatial Neural Mind Starfield & OpenTelemetry Connectome |
| :---: | :---: |
| ![Aria Quantum-Dot Studio](./docs/screenshots/07-aria-quantum-dot-studio.png) | ![Aria 3D Neural Mind Starfield](./docs/screenshots/08-aria-neural-mind-starfield.png) |
| **Quantum-Dot Studio (`src/Avatar.tsx` + `src/App.tsx`)** with live D-ID presence, 6-minute run-of-show bar, and MEDDICC `SKILL.md` lenses. | **8-Lobe WebGL `Three.js` Connectome** (`76+` active neurons, `91+` synapses) tracing live thoughts, IQ memories, and Guest DLP boundaries. |

### Dynamic Copilotforce Big-Screen Executive Sales Reports (`1280×720` SLDS 2 Cosmos SVG)

Modeled on official **Copilotforce** Native Mosaic skills (`forecast-narrative`, `team-pipeline`, `deal-signals`, `expansion-whitespace`, `renewal-radar`, `stakeholder-map`, `close-plan`, and `deal-review`) paired with **Salesforce SLDS 2 ("Cosmos")** + **Microsoft Work IQ** design tokens. Aria builds, switches tabs, queries ad-hoc records (`query_live_salesforce_crm`), and telestrates all **7 vector report views** live by voice on Microsoft Teams (`build_dynamic_sales_report`) or exports an executive `.docx` + `.html` + `.md` package from Studio:

| 01 · Forecast Bridge Waterfall & Quota Meter | 02 · Dual-Layer Stage Funnel & Maturity Donut |
| :---: | :---: |
| 01 · Executive Bento Sales Overview (Grow Revenue) | 02 · Global Customer Footprint World Map (Grow Revenue) |
| :---: | :---: |
| ![Executive Bento Sales Overview](./docs/screenshots/09-aria-copilotforce-forecast-waterfall.png) | ![Global Customer Footprint World Map](./docs/screenshots/10-aria-copilotforce-pipeline-funnel.png) |
| **`pipeline-review` & `forecast-narrative`:** Dark 3-KPI hero tower (`Total Pipeline`, `Weighted Revenue`, `Active Customers`), smooth cubic-bezier monthly sales & pipeline wave trends, regional ring donut, capsule stage bars, and Work IQ signal cards. | **`team-pipeline` & Global Footprint:** Live Salesforce `BillingCountry` hubs across **London · UK**, **New York · US**, **Frankfurt · EU**, and **Singapore · APAC** with transatlantic and EMEA–APAC deal corridors. |

| 03 · 180° Multi-Quarter Renewal & Risk Radar (Manage Risk) | 04 · Interactive What-If Stage Shift & Live Telestrator |
| :---: | :---: |
| ![180-Degree Semicircular Renewal Radar](./docs/screenshots/15-aria-copilotforce-churn-retention.png) | ![Interactive What-If Stage Shift and Telestrator](./docs/screenshots/16-aria-whatif-stage-shift-telestrator.png) |
| **`renewal-radar` & `customer-health`:** 180° semicircular 4-sector × 4-ring close-proximity radar (`Overdue & M365 Risk` -> `Closing This Quarter` -> `Q1 Wave` -> `Q2–H2 Horizon`) with monetary `$` bubble sizing and dashed Outlook/Teams risk halos. | **`simulate_pipeline_stage_shift` + `point_and_annotate_chart`:** Live What-If stage advancement (`Proposal -> Negotiation`) animating ghost bars, jump arc, `+$2.37M` weighted lift, Deal Desk & mid-funnel backfill knock-on effects, Aria's pointer cursor, and `LIVE DELTA` telestrator ring. |

| 05 · Deal Review & Deal Desk Margin Gates (Manage Risk) | 06 · Forward Growth Surge & Unlogged Work IQ Meeting Gap |
| :---: | :---: |
| ![Copilotforce Ranked Opportunities](./docs/screenshots/13-aria-copilotforce-opportunities-desk.png) | ![Copilotforce Sales Growth and Work IQ Gap](./docs/screenshots/14-aria-copilotforce-sales-growth.png) |
| **`deal-review`:** Ranked enterprise opportunities by deal size × win probability alongside live Deal Desk margin and compliance gate status. | **`discover_workiq_pipeline_gaps`:** Connects Microsoft 365 Work IQ upcoming customer meetings & emails with Salesforce MCP to spot unlogged expansion pipeline ready to sync live. |

| 07 · Buying Committee Power × Support Constellation | 08 · Close Plan, 6-Axis MEDDICC Radar & Copilot Cowork (Move Faster) |
| :---: | :---: |
| ![Copilotforce Stakeholder Heatmap](./docs/screenshots/11-aria-copilotforce-stakeholder-heatmap.png) | ![Copilotforce Close Plan MEDDICC and Cowork](./docs/screenshots/12-aria-copilotforce-close-plan-meddicc.png) |
| **`stakeholder-map`:** 3×3 Power × Stance constellation highlighting mobilized C-Suite sponsors, missing-email hygiene risks, and unthreaded `BUYER GAP` cells. | **`close-plan` & `call-follow-up` (`sync_workiq_deal_and_trigger_cowork`):** 5-gate dated Path-to-Signature swimlane, 6-axis hexagonal MEDDICC radar, live Teams Meeting Chat delta card, and automated Microsoft 365 Copilot / Cowork telemetry handoff. |

> Every image in [`./docs/screenshots/`](./docs/screenshots/) and [`./public/aria-avatar-poster.png`](./public/aria-avatar-poster.md) includes a paired `.md` companion document.

---

## Contents

- [Live Avatar & Shared Screen Gallery](#live-avatar--shared-screen-gallery)
- [Three Live Microsoft Teams Showcase Modes](#three-live-microsoft-teams-showcase-modes)
- [Dual-Stream Teams Media, WebRTC Lip-Sync & Natural Voice Architecture](#dual-stream-teams-media-webrtc-lip-sync--natural-voice-architecture)
- [System Topology](#system-topology)
- [Security, Guest DLP & Human-Confirmed CRM Governance](#security-guest-dlp--human-confirmed-crm-governance)
- [Capabilities Matrix](#capabilities-matrix)
- [Quickstart & Deployment](#quickstart--deployment)
- [Configuration Reference](#configuration-reference)
- [Copilot Managed Runtime (CMR) Onboarding](#copilot-managed-runtime-cmr-onboarding)
- [Repository Layout](#repository-layout)
- [Licence](#licence)
- [Disclaimer](#disclaimer)

---

## Three Live Microsoft Teams Showcase Modes

1. **Mode 1 — Hybrid Customer Product Demo (Live `www.microsoft.com` + Autonomous Split-Fleet Rebuild):**
   - Aria joins the Teams call as a live video teammate (`en-GB-Emily:MAI-Voice-2.1-Flash`, `Style = "excited"`, paired with the `human-conversation` skill for natural contractions, warm micro-acknowledgements, single merged greeting, and 1–2 sentence turns).
   - Opens the **real live `https://www.microsoft.com/en-gb/surface/devices/surface-laptop-7th-edition` webpage** inside an isolated `1280×720` headless Microsoft Edge CDP stage (`EdgeDesktopSession.cs`), automatically dismissing cookie consent banners, setting an `85%` desktop fit, pausing background marketing `<video>` loops, and responding to natural voice requests to click options, scroll, `zoom_out` / `zoom_in`, or spotlight specs with `#aria-telestrator`.
   - **Act IV Showstopper (`POST /api/demo/split-fleet-solve`):** When a buyer introduces a live capex ceiling + native `x64` driver constraint, Aria fans out 3 parallel lanes (`Foundry IQ` + `Salesforce MCP` + deterministic fleet solver), rewrites the commercial basket into a **2-SKU Intel Core Ultra Series 2 + Snapdragon X Elite Split Fleet** under the cap, and stages a non-mutating CRM Opportunity diff.

2. **Mode 2 — Internal Copilotforce 56-Tool Swarm Visualizer & Deal Desk (`src/salesforceSwarmViz.ts`):**
   - During internal account reviews, a salesperson asks Aria about live pipeline velocity, Account 360 health, Deal Desk approvals, or Contact hygiene.
   - Aria executes a **3-Worker Parallel OpenTelemetry-Traced Swarm** across **53 non-mutating read/draft tools** on the Entra-protected Salesforce MCP server (`get_pipeline_summary`, `get_account_360`, `search_contacts`, `get_deal_desk_status`, `get_activity_timeline`), renders a **`1280×720` Quantum-Dot Pipeline & Contact 360 dashboard** onto her Teams screen share, and asks whether to stage updates to **Opportunity** or **Contact** records.

3. **Mode 3 — Dual-Purpose Buyer Roleplay Simulator, Engagement Playback & Coaching Email (`src/salesCoachingEngine.ts`):**
   - Switches Aria's live Teams voice and avatar mid-call between **Sales Teammate**, **Tough Customer Buyer** (*Skeptical CFO*, *Zero-Trust CISO*, or *Pragmatic CIO*), and **Executive Sales Coach**.
   - Plays back both **real CRM engagements** and **fictitious benchmark calls** on screen with a 5-axis rubric + **Product Mastery Gap Matrix**, then dispatches an **HTML Coaching & Product Mastery Report** with inline stage screenshots + `.md` companion to explicit internal recipients.

---

## Dual-Stream Teams Media, WebRTC Lip-Sync & Natural Voice Architecture

| Layer | Engineering Solution |
| --- | --- |
| **Native Teams Camera Tile (`MainVideoSocket`)** | Dedicated `1280×720 @ 15 fps` NV12 video pump (`VideoTilePump`) streaming Aria's full-frame **D-ID V4 Expressive** avatar (`DidEchoSessionBridge.cs`). Whenever native screen sharing is active, `MainVideoSocket` stays 100% dedicated to Aria's face — never hijacked by a screen share. |
| **True 1:1 WebRTC Lip-Sync (`Track.Kind.Audio`)** | D-ID V4 Expressive dynamically buffers ~`1.0–1.6s` per phrase to synthesize co-articulated visemes and publishes a WebRTC RTP/RTCP-synchronized `Track.Kind.Audio` alongside `Track.Kind.Video` in `viewerRoom`. `DidEchoSessionBridge` attaches `<audio autoplay muted>` + `MediaStreamTrackProcessor`, downsamples `48 kHz -> 16 kHz` PCM16 gated by `stream-video/started` & `stream-video/done` + `_utteranceEpoch` / `_flushEpoch`, and streams chunks via `Runtime.addBinding` into a dedicated `ThreadPriority.Highest` `OutboundAudioPacer` with `0 ms` static offset, instant barge-in truncation, and automatic direct-PCM fallback. |
| **Separate Native Teams Screen Share (`AcsScreenShareBridge.cs`)** | Because `Microsoft.Skype.Bots.Media` restricts application-hosted bot `VbssSocket` to `Recvonly`, `AcsScreenShareBridge` mints passwordless Managed Identity `voip` tokens against Azure Communication Services and joins a lightweight `12 fps` `@azure/communication-calling` stage presenter (`Aria (Screen Share)`). `SalesCallCoordinator.IsOwnedScreenShareParticipant` unwraps Microsoft.Graph v5 Kiota `UntypedObject` entries via `JsonSerializationWriter` against server-minted `8:acs:...` identities (`ownedAcs=1`), auto-admitting Aria's presenter leg without ever triggering false external-participant restrictions (`restricted=false`). |
| **Live Webcam & Screen Vision (`look_at` / `capture_visual`)** | Captures live frames on demand from human participants' Teams webcams (`Modality.Video`) or shared screens (`Modality.VideoBasedScreenSharing`) via `VisualCapture` and analyzes them with `gpt-5.4-mini` multimodal vision. |
| **Expressive British Voice & Human Skill** | `Azure.AI.VoiceLive` (`gpt-realtime-2.1`) configured with **`en-GB-Emily:MAI-Voice-2.1-Flash`** (`Style = "excited"`) plus `integrations/rtbot/skills/human-conversation/SKILL.md` (natural contractions, spontaneous micro-reactions, 1–2 sentence turns, and single merged welcome). |
| **Zero-Jitter Media Scheduling** | Dedicated `ThreadPriority.Highest` OS audio pacer thread, `ProcessPriorityClass.BelowNormal` on all headless Edge subprocesses, `{ autoSubscribe: false }` on `echoRoom` (cutting duplicate 720p WebRTC video decode CPU by 50%), and automatic pausing of background `<video>` loops on live websites. |

---

## System Topology

```mermaid
flowchart LR
  subgraph Teams["Microsoft Teams Call"]
    Humans["Internal / Customer Attendees<br/>(Audio + Webcam + Screen)"]
    CamTile["Aria Native Camera Tile<br/>(MainVideoSocket · 1280x720)"]
    ScreenStage["Aria (Screen Share)<br/>(Native ACS Stage · 1280x720)"]
  end

  subgraph MediaHost["Windows Server Media Host (.NET 10)"]
    RtBot["RtBot Calling & Facilitator Host"]
    VoiceLive["VoiceLiveBridge<br/>gpt-realtime-2.1 · Emily MAI-Voice-2.1-Flash (Excited)"]
    Pacer["OutboundAudioPacer<br/>(ThreadPriority.Highest)"]
    DidBridge["DidEchoSessionBridge<br/>(LiveKit Echo + Track.Kind.Audio 48k->16k)"]
    EdgeCua["EdgeDesktopSession<br/>(Headless Edge CDP + Telestrator + Zoom)"]
    AcsBridge["AcsScreenShareBridge<br/>(@azure/communication-calling)"]
  end

  subgraph StudioAndCloud["Quantum-Dot Studio & Enterprise Cloud"]
    Studio["React 19 + Tailwind v4 + Three.js Studio<br/>(Loopback Bridge + Guest DLP)"]
    Foundry["Microsoft Foundry Hosted Agent<br/>(agent-framework 2.0.0 · GPT-5.4)"]
    SfMcp["Salesforce / Copilotforce MCP<br/>(MCP 2025-11-25 · 56 Tools + HITL Commit)"]
    Iq["Microsoft IQ 4 Pillars<br/>(Work IQ GA · Foundry IQ · Fabric IQ · Graph v1.0)"]
  end

  Humans <-->|"16kHz PCM + Webcam"| RtBot
  RtBot <--> VoiceLive
  VoiceLive -->|"PCM16 Speech"| DidBridge
  DidBridge -->|"720p Avatar JPEG"| CamTile
  DidBridge -->|"WebRTC-Synced 16kHz PCM"| Pacer
  Pacer -->|"20ms RTP"| Humans
  EdgeCua -->|"1280x720 Stage JPEG"| AcsBridge
  AcsBridge -->|"Native Screen Share"| ScreenStage
  Studio <-->|"CSRF + Operator Auth"| RtBot
  Studio <--> Foundry
  Foundry <--> SfMcp
  RtBot <--> Iq
  RtBot <-->|"Explicit Human Approval Only"| SfMcp
```

---

## Security, Guest DLP & Human-Confirmed CRM Governance

1. **Hardware-Isolated External-Guest DLP (`Meeting.IsRestricted`):**
   - Attendees are classified strictly by authenticated Entra `tenantId` (unwrapping Kiota `UntypedString` values via `ResolveUserTenantId`). Whenever any external, anonymous, or cross-tenant attendee is present:
     - Internal tools (`workiq_*`, Salesforce MCP queries, Foundry IQ, internal coaching/roleplay) are revoked (`HTTP 403`).
     - VoiceLive rotates to a clean restricted session (`RevokeAndFlush` + `_flushEpoch` + `DidEchoSessionBridge.ResetForRestrictionAsync`) so zero pre-arrival internal speech or WebRTC RTP packets can leak.
     - Any `orgSensitive` desktop board (such as Mode 2 Copilotforce Swarm or internal decks) is immediately cleared out-of-band (`__ariaEmergencyRevokeForRestriction`).
2. **Zero Unconfirmed LLM CRM or Mail Mutations:**
   - The Foundry Hosted Agent (`agents/aria-sales-teammate/main.py`) exposes **strictly read/draft tools** (`crmWrites: false`, public-IP DNS SSRF guards, no LLM-callable commit tool).
   - Actual Salesforce writes (`POST /api/salesforce/commit`) and Outlook/Recap dispatches (`POST /api/outlook/push`, `POST /api/recap/send`) require **`explicitHumanApproval: true`**, `callId` binding (`HTTP 409` if unbound during an active call), canonical SHA-256 payload digest verification, and fail-closed `uncertain` state ledgers (`SalesforceMutex`, `OutlookMutex`, `RecapMutex`).
3. **Loopback & Origin Hardening:**
   - The local Studio bridge (`server/index.ts`, `server/bridge.ts`) binds strictly to `127.0.0.1`, enforces `HttpOnly` session cookies + custom `X-Aria-Csrf` headers + strict origin checks, and strips all internal notes, speaker cues, and `recipientTeam` fields from public audience projections.
   - No secrets, API keys, tenant IDs, or credentials are stored in source control (`config/*.local.json`, `.env`, and `C:\rtbot\state\*.secret` DPAPI files are git-ignored).

---

## Capabilities Matrix

| # | Capability | Priority | Implementation Summary |
| --- | --- | --- | --- |
| **1** | **Live interactive avatar** | **Must** | Full-frame `1280×720` D-ID V4 Expressive avatar in Aria's native Teams camera tile (`MainVideoSocket`) with 1:1 WebRTC `Track.Kind.Audio` lip-sync and `en-GB-Emily:MAI-Voice-2.1-Flash` (`excited`). |
| **2** | **Joins the meeting & shares screen natively** | **Must** | Autonomous calendar join (`CalendarAutoJoinService`) + separate native Teams screen share (`AcsScreenShareBridge`) with Kiota-verified owned ACS identity (`restricted=false`). |
| **3** | **Sees participants (`look_at` / `capture_visual`)** | **Must** | Live Teams webcam (`source: "camera"`) and shared screen (`source: "screen"`) vision via `VisualCapture` + `gpt-5.4-mini`, with snapshot embedding into HTML recap emails. |
| **4** | **Real-time notes, gaps & facilitation** | **Must** | Dominant-speaker attribution, 10 dynamic `SKILL.md` domain lenses (MEDDICC, Strategy, Legal, Agile, Crisis, etc.), gap spotting, timeboxed agenda pacing, and room alignment %. |
| **5** | **Live web, deck & CRM demonstrations** | **Must** | Real `https://*.microsoft.com` browsing (`85%` fit, cookie dismissal, `zoom_out`/`zoom_in`, `#aria-telestrator` spotlight/zoom), OpenXML `.pptx` deck stage, Copilotforce Swarm board, and Buyer Roleplay stage. |
| **6** | **Grounded Q&A** | **Must** | Answers strictly from supplied deck slides and approved materials with verified citations, cascading source revocations, and localized declines when out of scope. |
| **7** | **Post-meeting summary & SOW export** | **Must** | OpenXML-validated US-Letter `.docx` + escaped `.md` companion (`server/docxExporter.ts`), inline-screenshot HTML recap email, and AI follow-up / Statement of Work drafts. |
| **8** | **Instant human organiser control** | **Must** | Preemptive `mute`, `pause`, `stop-share`, language switch (`en-GB`, `fr-FR`, `es-ES`, `de-DE`), and instant `remove` controls bypassing busy locks. |

---

## Quickstart & Deployment

### Prerequisites

- **Node.js 22+** and **npm 10+** (for the Quantum-Dot Operator & Audience Studio and ACS presenter bundle build)
- **Python 3.12 / 3.13** + `uv` (for the Microsoft Foundry Agent Framework hosted agent under `agents/aria-sales-teammate/`)
- **.NET 10 SDK (win-x64)** on the Azure Windows Server media host (configured via the sibling [`Aria-Realtime-Teams-Facilitator`](https://github.com/ITSpecialist111/Aria-Realtime-Teams-Facilitator) host setup)
- Azure CLI (`az`) signed into your target tenant when deploying to the media host or Microsoft Foundry

### 1. Run the Operator & Audience Studio Locally

```powershell
# 1. Install dependencies
npm install

# 2. Copy the example configuration (git-ignored) and populate your endpoints
Copy-Item config\diamond.example.json config\diamond.local.json

# 3. Run linter, unit tests (35/35), and production build
npm run lint
npm test
npm run build

# 4. Launch the loopback bridge + Vite Studio
npm run dev
```

### 2. Run & Test the Microsoft Foundry Hosted Agent (`agents/aria-sales-teammate/`)

```powershell
cd agents\aria-sales-teammate
Copy-Item .env.example .env   # Populate your Foundry project & MCP endpoints

uv sync
uv run python -m unittest test_main.py -v
uv run python main.py         # Exposes OpenAI Responses protocol on http://localhost:8088/responses
```

In VS Code, press **`F5`** to launch the agent directly with the **Microsoft Foundry Toolkit Agent Inspector** (`.vscode/launch.json`).

### 3. Build & Deploy the Teams Dual-Stream Sales Extension to the Media Host

Ensure `config\diamond.local.json` contains your `resourceGroup`, `vmName`, `botAppId`, `botUrl`, `acsEndpoint`, `acsResourceId`, `managedIdentityClientId`, and `salesforceMcpUrl`, then run:

```powershell
# Builds artifacts/acs-calling-bundle.js, stages C# sources + custom skills onto the VM,
# compiles Release net10.0-windows, acquires a zero-drop maintenance drain lease, and swaps RtBot:
pwsh -NoProfile -File scripts\Install-SalesExtension.ps1
```

---

## Configuration Reference

### Studio & Deployment Config (`config/diamond.local.json` — git-ignored)

| Key | Description |
| --- | --- |
| `tenantId` | Microsoft Entra tenant GUID used for internal-attendee classification. |
| `tenantDomain` | Primary internal email domain (e.g., `contoso.onmicrosoft.com`) enforced on internal recaps and coaching reports. |
| `resourceGroup`, `vmName` | Azure resource group and Windows Server VM name hosting `RtBot`. |
| `botAppId`, `botUrl` | Azure Bot Entra application ID and public HTTPS FQDN of the media host. |
| `managedIdentityClientId` | User-assigned Managed Identity client ID on the VM used for passwordless Foundry, ACS, and MCP token acquisition. |
| `acsEndpoint`, `acsResourceId` | Azure Communication Services endpoint and resource GUID powering Aria's separate native Teams screen share (`AcsScreenShareBridge`). |
| `salesforceMcpUrl`, `salesforceMcpResource` | HTTPS endpoint and Entra audience URI of your Lead-to-Quote Salesforce MCP server. |
| `modelEndpoint`, `model` | Azure AI Services endpoint and chat/vision deployment (e.g., `gpt-5.4-mini`) used by the Studio bridge. |
| `foundryProjectEndpoint`, `foundryAgentName` | Microsoft Foundry project endpoint and hosted agent name (`aria-sales-teammate`). |
| `foundryIqEndpoint`, `foundryIqKnowledgeBase` | Azure AI Search endpoint and Foundry IQ knowledge base (`2026-11-01-preview`). |

---

## Copilot Managed Runtime (CMR) Onboarding

The Studio frontend (`src/` -> `dist/`) builds cleanly as a static Vite bundle compatible with **Microsoft Copilot Managed Runtime** app hosting while keeping real-time Windows Teams media sockets on the dedicated Azure Windows Server media host:

```powershell
ms auth status
ms app init --display-name "Aria Sales Demo Agent" --build-path .\dist --build-command "npm run build"
npm run build
ms app dev
```

For **CMR Code Agents** (early-access preview), register interest at [aka.ms/cmrcodeagents-signup](https://aka.ms/cmrcodeagents-signup).

---

## Repository Layout

```text
Aria-Sales-Demo-Agent/
├── agents/aria-sales-teammate/        # Python 3.13 Microsoft Agent Framework hosted agent (Responses 2.0.0)
│   ├── .foundry/                      # Foundry agent metadata, evaluation datasets & commercial guardrails
│   ├── agent.yaml                     # Hosted agent container & protocol specification
│   ├── main.py                        # Read/draft Surface, Computer Use, Foundry IQ, Fabric IQ & Salesforce MCP tools
│   └── test_main.py                   # SSRF, MCP 2025-11-25 SSE/JSON-RPC, pricing & non-mutation unit tests
├── config/
│   └── diamond.example.json           # Sanitized configuration template (copy to diamond.local.json)
├── docs/screenshots/                  # Live Teams avatar, screen-share, Swarm, Coaching & Studio screenshots (+ .md)
├── integrations/rtbot/                # .NET 10 Windows media host extensions
│   ├── AcsScreenShareBridge.cs        # Separate native MS Teams screen share via ACS Web Calling SDK
│   ├── acsPresenterEntry.ts           # Loopback secure-context ACS presenter entry bundled via esbuild
│   ├── DidEchoSessionBridge.cs        # D-ID V4 Expressive LiveKit Echo + WebRTC Track.Kind.Audio 1:1 lip-sync
│   ├── EdgeDesktopSession.cs          # Isolated 1280x720 headless Edge CDP browser, zoom, cursor & telestrator
│   ├── NeuralTelemetryHub.cs          # OpenTelemetry ActivityListener & audit ring buffer
│   ├── Nv12FrameConverter.cs          # Unsafe GDI+ / NV12 YUV420 converter & PiP fallback compositor
│   ├── SalesCallCoordinator.cs        # Per-call tools, Kiota ACS identity guard, MCP client & HITL ledgers
│   ├── SalesController.cs             # Operator-authorized REST endpoints, drain lease & desktop actions
│   ├── VoiceLiveBridge.cs             # Azure AI Voice Live (gpt-realtime-2.1 + en-GB-Emily MAI-Voice-2.1-Flash)
│   └── skills/                        # Custom default profile & gemini-4-neon human-conversation SKILL.md
├── public/                            # Studio static assets including Aria D-ID avatar poster (+ .md)
├── scripts/
│   ├── build-acs-presenter.mjs        # Bundles @azure/communication-calling into artifacts/acs-calling-bundle.js
│   ├── Build-ShowcaseDeck.mjs         # Generates & OpenXML-validates the 6-slide showcase .pptx (+ .md)
│   ├── Inspect-AriaHost.ps1           # Read-only health & configuration inspector for the Windows media host
│   ├── Install-SalesExtension.ps1     # Drain-gated remote builder, skill installer & atomic rollback deployer
│   └── Recover-AriaService.ps1        # Non-destructive Windows Service recovery helper
├── server/                            # Loopback Node/TypeScript security bridge, .pptx parser & .docx exporter
├── src/                               # React 19 + Tailwind v4 + GSAP + Three.js Quantum-Dot Studio
└── tests/                             # 35 unit & integration tests (DLP, CSRF, MCP, Loom, Swarm & Coaching)
```

---

## Licence

Released under the [MIT License](./LICENSE).

## Disclaimer

This repository is an independent personal open-source engineering showcase. It is **not** an official Microsoft, Salesforce, or D-ID product, sample, or endorsed architecture, and is provided "as is" without warranty of any kind. All company, bank, and deal scenarios shown in screenshots and test fixtures (such as *Alpine Meridian Bank AG* and *Nordic Freight Group*) are 100% synthetic demonstration data. Always review organizational security, compliance, recording-notice, and data-residency policies before connecting any AI agent to live meetings or enterprise systems.
