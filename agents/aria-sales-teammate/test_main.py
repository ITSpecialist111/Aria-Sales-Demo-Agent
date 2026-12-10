import json
import unittest

import main as agent_main


class TestAriaSalesTeammateHardening(unittest.TestCase):
    def test_ssrf_blocks_http_loopback_metadata_and_untrusted_hosts(self) -> None:
        old = agent_main.os.environ.get("SALESFORCE_MCP_URL")
        try:
            for bad in [
                "http://your-salesforce-mcp.azurecontainerapps.io/mcp",
                "https://169.254.169.254/metadata/instance",
                "https://127.0.0.1:8080/mcp",
                "https://[::1]/mcp",
                "https://evil.example.com/mcp",
                "https://user:pass@your-salesforce-mcp.azurecontainerapps.io/mcp",
            ]:
                agent_main.os.environ["SALESFORCE_MCP_URL"] = bad
                with self.assertRaises(ValueError, msg=f"Should reject {bad}"):
                    agent_main._validated_sf_mcp_url()
        finally:
            if old is None:
                agent_main.os.environ.pop("SALESFORCE_MCP_URL", None)
            else:
                agent_main.os.environ["SALESFORCE_MCP_URL"] = old

    def test_mcp_sse_and_jsonrpc_parser_handles_multi_event_frames_and_errors(self) -> None:
        sse = (
            "event: ping\ndata: keepalive\n\n"
            'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"OK-PAYLOAD"}]}}\n\n'
        )
        parsed = agent_main._extract_jsonrpc_message(sse, expected_id=2)
        self.assertEqual(parsed["content"][0]["text"], "OK-PAYLOAD")

        with self.assertRaises(RuntimeError):
            agent_main._extract_jsonrpc_message(
                '{"jsonrpc":"2.0","id":2,"error":{"code":-32602,"message":"Invalid params"}}',
                expected_id=2,
            )

        with self.assertRaises(RuntimeError):
            agent_main._extract_jsonrpc_message(
                '{"jsonrpc":"2.0","id":2,"result":{"isError":true,"content":[{"text":"Denied"}]}}',
                expected_id=2,
            )

    def test_surface_pricing_preserves_exact_cents_and_processor_delta(self) -> None:
        snap = json.loads(
            agent_main.get_surface_catalog_and_quote(
                screen_size="15",
                processor="snapdragon-x-elite",
                ram_gb=32,
                storage_gb=1024,
                finish="Sapphire",
                quantity=25,
                include_w365_cloud_pc=True,
            )
        )
        self.assertEqual(snap["pricing"]["netUnit"], 2159.10)
        self.assertEqual(snap["pricing"]["hardwareTotal"], 53977.50)

        intel = json.loads(
            agent_main.get_surface_catalog_and_quote(
                screen_size="15",
                processor="intel-core-ultra-7",
                ram_gb=32,
                storage_gb=1024,
                finish="Sapphire",
                quantity=25,
                include_w365_cloud_pc=True,
            )
        )
        self.assertEqual(intel["pricing"]["netUnit"], 2294.10)
        self.assertEqual(intel["pricing"]["hardwareTotal"], 57352.50)

    def test_no_llm_callable_crm_write_tool_exists(self) -> None:
        self.assertFalse(hasattr(agent_main, "salesforce_commit_confirmed_update"))

    def test_mcp_protocol_and_foundry_iq_ssrf_guard(self) -> None:
        self.assertEqual(agent_main.MCP_PROTOCOL_VERSION, "2025-11-25")
        self.assertEqual(agent_main.FOUNDRY_IQ_API_VERSION, "2026-11-01-preview")
        old_ep = agent_main.os.environ.get("FOUNDRY_IQ_ENDPOINT")
        old_kb = agent_main.os.environ.get("FOUNDRY_IQ_KNOWLEDGE_BASE")
        try:
            for bad_ep in [
                "http://your-foundry-iq-search.search.windows.net",
                "https://169.254.169.254",
                "https://evil.example.com",
            ]:
                agent_main.os.environ["FOUNDRY_IQ_ENDPOINT"] = bad_ep
                with self.assertRaises(ValueError):
                    agent_main._validated_foundry_iq_url()
            agent_main.os.environ["FOUNDRY_IQ_ENDPOINT"] = "https://your-foundry-iq-search.search.windows.net"
            agent_main.os.environ["FOUNDRY_IQ_KNOWLEDGE_BASE"] = "bad/kb';--"
            with self.assertRaises(ValueError):
                agent_main._validated_foundry_iq_url()
        finally:
            if old_ep is None:
                agent_main.os.environ.pop("FOUNDRY_IQ_ENDPOINT", None)
            else:
                agent_main.os.environ["FOUNDRY_IQ_ENDPOINT"] = old_ep
            if old_kb is None:
                agent_main.os.environ.pop("FOUNDRY_IQ_KNOWLEDGE_BASE", None)
            else:
                agent_main.os.environ["FOUNDRY_IQ_KNOWLEDGE_BASE"] = old_kb

    def test_mcp_client_propagates_protocol_version_header_and_checks_notification_status(self) -> None:
        import asyncio
        from unittest.mock import patch

        sent_requests: list[tuple[dict[str, str], dict[str, object]]] = []

        class FakeResp:
            def __init__(self, status_code: int, text: str = "", headers: dict[str, str] | None = None) -> None:
                self.status_code = status_code
                self.text = text
                self.headers = headers or {}

            def raise_for_status(self) -> None:
                if self.status_code >= 400:
                    raise RuntimeError(f"HTTP {self.status_code}")

        class FakeAsyncClient:
            def __init__(self, **_: object) -> None:
                self.step = 0

            async def __aenter__(self) -> "FakeAsyncClient":
                return self

            async def __aexit__(self, *_: object) -> None:
                return None

            async def post(self, _url: str, headers: dict[str, str], json: dict[str, object]) -> FakeResp:
                sent_requests.append((dict(headers), dict(json)))
                self.step += 1
                if self.step == 1:
                    return FakeResp(
                        200,
                        '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-11-25","capabilities":{}}}',
                        {"mcp-session-id": "sess-123"},
                    )
                if self.step == 2:
                    return FakeResp(202, "")
                return FakeResp(
                    200,
                    '{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"OK-MCP"}]}}',
                )

        with (
            patch.object(agent_main, "_validated_sf_mcp_url", return_value="https://salesforce-mcp.example/mcp"),
            patch.object(agent_main, "_acquire_sf_mcp_bearer_token", return_value="test-entra-token"),
            patch.object(agent_main.httpx, "AsyncClient", FakeAsyncClient),
        ):
            out = asyncio.run(agent_main._call_salesforce_mcp("get_sales_dashboard", {}))
        self.assertEqual(out, "OK-MCP")
        self.assertEqual(len(sent_requests), 3)
        for hdrs, _ in sent_requests:
            self.assertEqual(hdrs.get("Authorization"), "Bearer test-entra-token")
        self.assertEqual(sent_requests[1][0].get("MCP-Protocol-Version"), "2025-11-25")
        self.assertEqual(sent_requests[1][0].get("Mcp-Session-Id"), "sess-123")
        self.assertEqual(sent_requests[2][0].get("MCP-Protocol-Version"), "2025-11-25")

    def test_local_env_and_build_agent_resolve_gpt_5_4(self) -> None:
        from pathlib import Path
        from unittest.mock import MagicMock, patch

        env_path = Path(__file__).with_name(".env")
        if env_path.exists():
            env_text = env_path.read_text(encoding="utf-8")
            self.assertIn("FOUNDRY_MODEL_DEPLOYMENT_NAME=gpt-5.4", env_text)
            self.assertIn("AZURE_AI_MODEL_DEPLOYMENT_NAME=gpt-5.4", env_text)
            self.assertNotIn("gpt-5.2", env_text)

        captured: dict[str, object] = {}

        def fake_chat_client(**kwargs: object) -> MagicMock:
            captured.update(kwargs)
            return MagicMock()

        with patch.object(agent_main, "FoundryChatClient", side_effect=fake_chat_client), patch.object(
            agent_main, "Agent", return_value=MagicMock()
        ), patch.dict(
            agent_main.os.environ,
            {"MODEL_PROJECT_ENDPOINT": "https://your-foundry-account.services.ai.azure.com/api/projects/your-project"},
            clear=False,
        ):
            agent_main.load_dotenv(env_path, override=True)
            agent_main.build_agent()
        self.assertEqual(captured.get("model"), "gpt-5.4")


if __name__ == "__main__":
    unittest.main()
