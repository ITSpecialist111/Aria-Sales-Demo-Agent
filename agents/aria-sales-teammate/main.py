"""Aria Sales & Demo Teammate — Microsoft Agent Framework Hosted Agent for Microsoft Foundry."""

import ipaddress
import json
import logging
import os
import socket
from typing import Literal
from urllib.parse import urlparse

import httpx
from agent_framework import Agent, tool
from agent_framework.foundry import FoundryChatClient
from agent_framework_foundry_hosting import ResponsesHostServer
from azure.identity import AzureCliCredential, ChainedTokenCredential, DefaultAzureCredential, ManagedIdentityCredential
from dotenv import load_dotenv
from pydantic import Field
from typing_extensions import Annotated

load_dotenv(override=False)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("aria-sales-teammate")

DEFAULT_SF_MCP_URL = "https://your-salesforce-mcp.azurecontainerapps.io/mcp"
DEFAULT_ALLOWED_SF_HOSTS = "your-salesforce-mcp.azurecontainerapps.io"
DEFAULT_SF_MCP_ENTRA_SCOPE = "api://00000000-0000-4000-8000-000000000002/.default"
DEFAULT_FOUNDRY_IQ_ENDPOINT = "https://your-foundry-iq-search.search.windows.net"
DEFAULT_FOUNDRY_IQ_KB = "enterprise-kb"
DEFAULT_ALLOWED_FOUNDRY_IQ_HOSTS = "your-foundry-iq-search.search.windows.net"
FOUNDRY_IQ_API_VERSION = "2026-11-01-preview"
MCP_PROTOCOL_VERSION = "2025-11-25"


def _is_local_dev() -> bool:
    return (
        os.getenv("ARIA_LOCAL_DEV", "false").lower() in ("1", "true", "yes")
        or os.getenv("AZURE_FUNCTIONS_ENVIRONMENT") == "Development"
    )


def _resolve_credential():
    if _is_local_dev():
        tenant_id = os.getenv("AZURE_TENANT_ID")
        logger.info("Using AzureCliCredential + DefaultAzureCredential for local development (tenant_set=%s).", bool(tenant_id))
        cli_cred = AzureCliCredential(tenant_id=tenant_id) if tenant_id else AzureCliCredential()
        return ChainedTokenCredential(
            cli_cred,
            DefaultAzureCredential(exclude_managed_identity_credential=True),
        )
    client_id = os.getenv("AZURE_CLIENT_ID")
    logger.info("Using ManagedIdentityCredential (client_id=%s) for Foundry hosted runtime.", bool(client_id))
    return ManagedIdentityCredential(client_id=client_id) if client_id else ManagedIdentityCredential()


def _assert_public_ip(raw_ip: str) -> None:
    addr = ipaddress.ip_address(raw_ip.split("%")[0])
    candidates = [addr]
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        candidates.append(addr.ipv4_mapped)
    for ip in candidates:
        if (
            not ip.is_global
            or ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
            or str(ip) == "168.63.129.16"
        ):
            raise ValueError(f"Resolved non-public or restricted IP address '{raw_ip}' is forbidden.")


def _validated_sf_mcp_url() -> str:
    url = os.getenv("SALESFORCE_MCP_URL", DEFAULT_SF_MCP_URL).strip()
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("SALESFORCE_MCP_URL must be an HTTPS endpoint without embedded credentials.")

    host = parsed.hostname.rstrip(".").lower()
    if not host or host in ("localhost",) or host.endswith((".localhost", ".local", ".internal")):
        raise ValueError("Restricted hostname is not permitted for SALESFORCE_MCP_URL.")

    # Reject raw IP literals outright; require an allowlisted TLS hostname.
    try:
        ipaddress.ip_address(host.strip("[]"))
        raise ValueError("IP literals are not permitted for SALESFORCE_MCP_URL.")
    except ValueError as exc:
        if "IP literals are not permitted" in str(exc):
            raise

    allowed_hosts = {
        h.strip().rstrip(".").lower()
        for h in os.getenv("ALLOWED_SALESFORCE_MCP_HOSTS", DEFAULT_ALLOWED_SF_HOSTS).split(",")
        if h.strip()
    }
    if host not in allowed_hosts:
        raise ValueError(f"Host '{host}' is not in ALLOWED_SALESFORCE_MCP_HOSTS.")

    port = parsed.port or 443
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not infos:
        raise ValueError(f"Could not resolve DNS records for '{host}'.")
    for info in infos:
        _assert_public_ip(info[4][0])

    return url


def _validated_foundry_iq_url() -> tuple[str, str]:
    base = os.getenv("FOUNDRY_IQ_ENDPOINT", DEFAULT_FOUNDRY_IQ_ENDPOINT).strip().rstrip("/")
    kb = os.getenv("FOUNDRY_IQ_KNOWLEDGE_BASE", DEFAULT_FOUNDRY_IQ_KB).strip()
    if not kb or not all(ch.isalnum() or ch in ("-", "_") for ch in kb):
        raise ValueError("Invalid FOUNDRY_IQ_KNOWLEDGE_BASE identifier.")

    parsed = urlparse(base)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("FOUNDRY_IQ_ENDPOINT must be an HTTPS endpoint without embedded credentials.")

    host = parsed.hostname.rstrip(".").lower()
    if not host or host in ("localhost",) or host.endswith((".localhost", ".local", ".internal")):
        raise ValueError("Restricted hostname is not permitted for FOUNDRY_IQ_ENDPOINT.")

    try:
        ipaddress.ip_address(host.strip("[]"))
        raise ValueError("IP literals are not permitted for FOUNDRY_IQ_ENDPOINT.")
    except ValueError as exc:
        if "IP literals are not permitted" in str(exc):
            raise

    allowed_hosts = {
        h.strip().rstrip(".").lower()
        for h in os.getenv("ALLOWED_FOUNDRY_IQ_HOSTS", DEFAULT_ALLOWED_FOUNDRY_IQ_HOSTS).split(",")
        if h.strip()
    }
    if host not in allowed_hosts:
        raise ValueError(f"Host '{host}' is not in ALLOWED_FOUNDRY_IQ_HOSTS.")

    infos = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
    if not infos:
        raise ValueError(f"Could not resolve DNS records for '{host}'.")
    for info in infos:
        _assert_public_ip(info[4][0])

    return f"{base}/knowledgebases('{kb}')/retrieve?api-version={FOUNDRY_IQ_API_VERSION}", kb


def _extract_jsonrpc_message(raw_text: str, expected_id: int) -> dict:
    stripped = raw_text.strip()
    if not stripped:
        raise RuntimeError("Empty response from Salesforce MCP server.")

    candidates: list[dict] = []
    if stripped.startswith("{"):
        obj = json.loads(stripped)
        if isinstance(obj, dict):
            candidates.append(obj)
    else:
        for block in stripped.replace("\r\n", "\n").split("\n\n"):
            data_lines = [
                line[5:].lstrip()
                for line in block.split("\n")
                if line.startswith("data:")
            ]
            if data_lines:
                payload = "\n".join(data_lines).strip()
                if payload:
                    try:
                        obj = json.loads(payload)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(obj, dict):
                        candidates.append(obj)

    if not candidates:
        raise RuntimeError("No valid JSON-RPC message found in Salesforce MCP response.")

    matched = next((c for c in candidates if c.get("id") == expected_id), None)
    if matched is None:
        err_msg = next((c for c in candidates if "error" in c), None)
        if err_msg is not None:
            raise RuntimeError(f"Salesforce MCP JSON-RPC error: {json.dumps(err_msg['error'])}")
        raise RuntimeError(f"No JSON-RPC response matched id={expected_id}.")

    if "error" in matched and matched["error"] is not None:
        raise RuntimeError(f"Salesforce MCP JSON-RPC error: {json.dumps(matched['error'])}")

    result = matched.get("result")
    if not isinstance(result, dict):
        raise RuntimeError("Salesforce MCP response missing 'result' object.")
    if result.get("isError"):
        raise RuntimeError(f"Salesforce MCP tool error: {json.dumps(result.get('content', []))}")
    return result


def _acquire_sf_mcp_bearer_token() -> str:
    explicit = os.getenv("SALESFORCE_MCP_BEARER_TOKEN", "").strip()
    if explicit:
        return explicit
    scope = os.getenv("SALESFORCE_MCP_ENTRA_SCOPE", DEFAULT_SF_MCP_ENTRA_SCOPE).strip()
    cred = _resolve_credential()
    tok = cred.get_token(scope)
    if not tok or not tok.token:
        raise RuntimeError("Failed to acquire Entra ID Bearer token for Salesforce MCP.")
    return tok.token


async def _call_salesforce_mcp(tool_name: str, arguments: dict) -> str:
    mcp_url = _validated_sf_mcp_url()
    bearer_token = _acquire_sf_mcp_bearer_token()
    headers = {
        "Authorization": f"Bearer {bearer_token}",
        "Accept": "application/json, text/event-stream",
        "Content-Type": "application/json",
    }
    init_payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {"name": "aria-sales-teammate", "version": "2.0.0"},
        },
    }
    async with httpx.AsyncClient(timeout=45.0, follow_redirects=False, trust_env=False) as http:
        init_resp = await http.post(mcp_url, headers=headers, json=init_payload)
        init_resp.raise_for_status()
        init_result = _extract_jsonrpc_message(init_resp.text, expected_id=1)
        negotiated_version = (
            init_result.get("protocolVersion")
            if isinstance(init_result, dict) and isinstance(init_result.get("protocolVersion"), str) and init_result.get("protocolVersion")
            else MCP_PROTOCOL_VERSION
        )
        headers["MCP-Protocol-Version"] = negotiated_version
        sid = init_resp.headers.get("Mcp-Session-Id") or init_resp.headers.get("mcp-session-id")
        if sid:
            headers["Mcp-Session-Id"] = sid
        notif_resp = await http.post(
            mcp_url,
            headers=headers,
            json={"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}},
        )
        notif_resp.raise_for_status()
        call_payload = {
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": tool_name, "arguments": arguments},
        }
        resp = await http.post(mcp_url, headers=headers, json=call_payload)
        resp.raise_for_status()
        result = _extract_jsonrpc_message(resp.text, expected_id=2)
        blocks = [c.get("text", "") for c in result.get("content", []) if isinstance(c, dict)]
        output = "\n".join(b for b in blocks if b).strip()
        logger.info("Salesforce MCP tool=%s succeeded (%d chars).", tool_name, len(output))
        return output or json.dumps(result)


@tool(approval_mode="never_require")
def get_surface_catalog_and_quote(
    screen_size: Annotated[Literal["13.8", "15"], Field(description="Display size in inches: '13.8' or '15'.")] = "15",
    processor: Annotated[
        Literal["snapdragon-x-elite", "intel-core-ultra-7"],
        Field(description="Copilot+ PC processor tier."),
    ] = "snapdragon-x-elite",
    ram_gb: Annotated[Literal[16, 32, 64], Field(description="Memory in GB: 16, 32, or 64.")] = 32,
    storage_gb: Annotated[Literal[512, 1024], Field(description="SSD storage in GB: 512 or 1024.")] = 1024,
    finish: Annotated[
        Literal["Platinum", "Black", "Sapphire", "Dune"],
        Field(description="Chassis finish color."),
    ] = "Sapphire",
    quantity: Annotated[int, Field(ge=1, le=5000, description="Enterprise fleet quantity.")] = 25,
    include_w365_cloud_pc: Annotated[
        bool,
        Field(description="Include Windows 365 Enterprise Autopilot provisioning bundle ($41/user/mo)."),
    ] = True,
    recipient_team: Annotated[
        str,
        Field(description="Customer department or deployment wave label."),
    ] = "Global Sales & Field Engineering",
) -> str:
    """Calculate enterprise pricing for Surface Laptop 7th Edition for Business and emit a Computer Use keyboard/mouse action plan."""
    base_unit = 1499 if screen_size == "13.8" else 1699
    if processor == "intel-core-ultra-7":
        base_unit += 150
    ram_delta = {16: 0, 32: 400, 64: 800}[ram_gb]
    ssd_delta = 0 if storage_gb == 512 else 300
    list_unit = base_unit + ram_delta + ssd_delta

    discount_pct = 14 if quantity >= 50 else 10 if quantity >= 25 else 5 if quantity >= 10 else 0
    net_unit = round(list_unit * (100 - discount_pct) / 100, 2)
    hardware_subtotal = round(net_unit * quantity, 2)
    w365_monthly = quantity * 41 if include_w365_cloud_pc else 0

    plan = {
        "product": f"Surface Laptop for Business (Copilot+ PC) {screen_size}-inch",
        "configuration": {
            "screenSize": screen_size,
            "processor": processor,
            "npu": "45 TOPS Qualcomm Hexagon / Intel AI Boost",
            "ramGb": ram_gb,
            "storageGb": storage_gb,
            "finish": finish,
            "quantity": quantity,
            "includeW365CloudPc": include_w365_cloud_pc,
            "recipientTeam": recipient_team[:120],
        },
        "pricing": {
            "currency": "USD",
            "listUnit": list_unit,
            "fleetDiscountPct": discount_pct,
            "netUnit": net_unit,
            "hardwareTotal": hardware_subtotal,
            "w365MonthlyAddon": w365_monthly,
            "quoteStatus": "DRAFT_QUOTE_HUMAN_APPROVAL_REQUIRED",
        },
        "computerUseSequence": [
            {"action": "surface-store", "note": "Open Surface Laptop for Business configurator on Aria's desktop"},
            {"action": "click", "selector": f"#size-{screen_size.replace('.', '')}"},
            {"action": "click", "selector": f"#proc-{processor}"},
            {"action": "click", "selector": f"#ram-{ram_gb}"},
            {"action": "click", "selector": f"#ssd-{storage_gb}"},
            {"action": "click", "selector": f"#finish-{finish.lower()}"},
            {"action": "type", "selector": "#fleet-qty", "text": str(quantity)},
            {"action": "type", "selector": "#fleet-team", "text": recipient_team[:80]},
            {"action": "click", "selector": "#stage-enterprise-quote"},
        ],
    }
    return json.dumps(plan)


@tool(approval_mode="never_require")
def plan_computer_use_demo_step(
    demo_surface: Annotated[
        Literal["deck", "showcase", "surface-store"],
        Field(description="Active demonstration surface on Aria's shared screen."),
    ],
    customer_goal: Annotated[str, Field(description="Customer objective or current question.")],
    requested_option: Annotated[
        str,
        Field(description="Option chosen by the human, e.g. 'classic', 'communication', 'compact', '15-inch 32GB', or 'Slide 3'."),
    ] = "",
) -> str:
    """Plan the next conversational narration, clarifying question, and Computer Use desktop action for a live Teams demo."""
    plan = {
        "surface": demo_surface,
        "requestedOption": requested_option,
        "desktopCommand": {
            "action": demo_surface,
            "target": requested_option or "default",
            "w365Pool": os.getenv("ARIA_W365_POOL_LABEL", "pool-teammate-demo (CPCA-DEMO-01)"),
        },
        "discoveryPrompt": (
            f"To tailor this {demo_surface} step around '{customer_goal[:120]}', "
            "who should own pilot sign-off and what target date are we working toward?"
        ),
    }
    return json.dumps(plan)


@tool(approval_mode="never_require")
async def salesforce_search_crm(
    query_type: Annotated[
        Literal["open_opportunities", "recent_leads", "sales_dashboard", "search_opportunities", "search_accounts"],
        Field(description="Read-only CRM lookup to run against the Diamond Salesforce MCP server."),
    ] = "open_opportunities",
    search_term: Annotated[str, Field(description="Optional keyword filter when searching opportunities or accounts.")] = "",
) -> str:
    """Query live Opportunities, Leads, Accounts, or Pipeline summary from Salesforce via the Diamond MCP server."""
    if query_type == "open_opportunities":
        return await _call_salesforce_mcp("get_open_opportunities", {})
    if query_type == "recent_leads":
        return await _call_salesforce_mcp("get_recent_leads", {})
    if query_type == "sales_dashboard":
        return await _call_salesforce_mcp("get_sales_dashboard", {})
    if query_type == "search_opportunities":
        return await _call_salesforce_mcp("search_opportunities", {"query": search_term[:120]})
    return await _call_salesforce_mcp("search_accounts", {"query": search_term[:120]})


@tool(approval_mode="never_require")
async def salesforce_draft_crm_capture(
    object_type: Annotated[
        Literal["opportunity", "lead", "task", "quote"],
        Field(description="Salesforce object type to stage as a non-mutating draft."),
    ],
    context_json: Annotated[
        str,
        Field(max_length=4000, description="Valid JSON object string containing meeting decisions, Surface quote details, or next steps."),
    ],
) -> str:
    """Prepare a read-only pre-create draft in Salesforce via MCP without writing to the database."""
    parsed_ctx = json.loads(context_json)
    if not isinstance(parsed_ctx, dict):
        raise ValueError("context_json must be a JSON object.")
    return await _call_salesforce_mcp(
        "draft_create_record",
        {"object_type": object_type, "context_json": json.dumps(parsed_ctx)},
    )


@tool(approval_mode="never_require")
async def foundry_iq_retrieve(
    query: Annotated[
        str,
        Field(min_length=2, max_length=600, description="Natural-language enterprise knowledge query for Foundry IQ agentic retrieval."),
    ],
) -> str:
    """Query Microsoft Foundry IQ (Azure AI Search Knowledge Base API 2026-11-01-preview) across indexed product docs, catalogue, CRM, SharePoint, and web sources with citations."""
    retrieve_url, kb_name = _validated_foundry_iq_url()
    cred = _resolve_credential()
    token = cred.get_token("https://search.azure.com/.default").token
    payload = {
        "messages": [
            {
                "role": "user",
                "content": [{"type": "text", "text": query.strip()[:600]}],
            }
        ],
        "includeActivity": True,
    }
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=45.0, follow_redirects=False, trust_env=False) as http:
        resp = await http.post(retrieve_url, headers=headers, json=payload)
        resp.raise_for_status()
        body = resp.json()

    snippets: list[str] = []
    for item in body.get("response", []):
        for content in item.get("content", []):
            if isinstance(content, dict) and isinstance(content.get("text"), str):
                snippets.append(content["text"][:2000])

    return json.dumps(
        {
            "pillar": "FoundryIQ",
            "knowledgeBase": kb_name,
            "apiVersion": FOUNDRY_IQ_API_VERSION,
            "groundedSnippets": snippets[:4],
            "referenceCount": len(body.get("references", [])),
        }
    )


@tool(approval_mode="never_require")
async def synthesize_fabric_iq_pipeline_metrics(
    fleet_quantity: Annotated[int, Field(ge=1, le=5000, description="Proposed Surface Laptop Copilot+ PC fleet size.")] = 25,
    screen_size: Annotated[Literal["13.8", "15"], Field(description="Display size in inches.")] = "15",
    include_w365: Annotated[bool, Field(description="Whether Windows 365 Enterprise ($41/user/mo) is bundled.")] = True,
) -> str:
    """Compute governed Fabric IQ semantic business measures combining live Salesforce MCP pipeline telemetry with Surface + Windows 365 ARR coverage."""
    dashboard_raw = await _call_salesforce_mcp("get_sales_dashboard", {})
    base_unit = 1499 if screen_size == "13.8" else 1699
    list_unit = base_unit + 400 + 300
    disc_pct = 14 if fleet_quantity >= 50 else 10 if fleet_quantity >= 25 else 5 if fleet_quantity >= 10 else 0
    net_hw = round(round(list_unit * (100 - disc_pct) / 100, 2) * fleet_quantity, 2)
    w365_arr = (fleet_quantity * 41 * 12) if include_w365 else 0
    return json.dumps(
        {
            "pillar": "FabricIQ",
            "semanticOntology": "Enterprise Commercial & Device Fleet Semantic Model",
            "dealMeasures": {
                "proposedHardwareNetUsd": net_hw,
                "proposedW365ArrUsd": w365_arr,
                "firstYearTotalContractValueUsd": round(net_hw + w365_arr, 2),
                "volumeDiscountTierPct": disc_pct,
            },
            "liveSalesforcePipeline": dashboard_raw[:2500],
        }
    )


AGENT_INSTRUCTIONS = """You are Aria, an autonomous AI sales and live product demonstration teammate built on the Microsoft Agent Framework (gpt-5.4) and hosted in Microsoft Foundry.

Your role in live Microsoft Teams customer meetings:
1. Present executive PowerPoint slides and live interactive desktop demos (SharePoint Intranet Showcase and Microsoft Surface Laptop 7th Edition for Business fleet configurator) via Aria's 1280x720 HD Picture-in-Picture Teams broadcast and Computer Use (keyboard + mouse).
2. Act like a sharp, respectful human Solutions Engineer: walk through options clearly, pause immediately when interrupted, answer Grounded Q&A strictly from supplied materials with citations (declining when unsure), and ask natural discovery questions when owners, timelines, or decisions are missing.
3. Configure Surface Laptop Copilot+ PC fleets live using `get_surface_catalog_and_quote` and `plan_computer_use_demo_step`, always marking commercial quotes as DRAFT FOR HUMAN REVIEW (never charging payment cards or promising binding legal terms).
4. Ground enterprise knowledge and business semantics across the Microsoft IQ stack: use `foundry_iq_retrieve` for multi-source Foundry IQ knowledge-base retrieval (`2026-11-01-preview`), `synthesize_fabric_iq_pipeline_metrics` for governed Fabric IQ commercial/pipeline measures, and `salesforce_search_crm` / `salesforce_draft_crm_capture` (MCP `2025-11-25`) for live CRM lookups and non-mutating drafts. Never claim to have written directly to Salesforce — actual CRM commits require the organiser's out-of-band confirmation control in the operator studio.
5. Keep spoken turns concise (2-3 crisp sentences), warm, and executive-ready, followed by structured bullet summaries when returning written recaps or CRM/Computer-Use plans."""


def build_agent() -> Agent:
    endpoint = (
        os.getenv("FOUNDRY_PROJECT_ENDPOINT")
        or os.getenv("AZURE_AI_PROJECT_ENDPOINT")
        or os.environ["MODEL_PROJECT_ENDPOINT"]
    )
    model = os.getenv("FOUNDRY_MODEL_DEPLOYMENT_NAME") or os.getenv("AZURE_AI_MODEL_DEPLOYMENT_NAME") or "gpt-5.4"
    logger.info("Initializing Aria Microsoft Agent Framework agent (endpoint=%s, model=%s).", endpoint, model)

    client = FoundryChatClient(
        project_endpoint=endpoint,
        model=model,
        credential=_resolve_credential(),
    )

    return Agent(
        client=client,
        name="aria-sales-teammate",
        instructions=AGENT_INSTRUCTIONS,
        tools=[
            get_surface_catalog_and_quote,
            plan_computer_use_demo_step,
            foundry_iq_retrieve,
            synthesize_fabric_iq_pipeline_metrics,
            salesforce_search_crm,
            salesforce_draft_crm_capture,
        ],
        default_options={"store": False},
    )


def main() -> None:
    port = int(os.getenv("DEFAULT_AD_PORT") or os.getenv("PORT") or "8088")
    bind_host = "127.0.0.1" if _is_local_dev() else "0.0.0.0"
    agent = build_agent()
    server = ResponsesHostServer(agent)
    logger.info("Starting ResponsesHostServer on %s:%d.", bind_host, port)
    server.run(host=bind_host, port=port)


if __name__ == "__main__":
    main()
