"""AIO GitOps service providers (AIOStreams, AIOMetadata, AIOManager)."""

import base64
import concurrent.futures
import copy
import json
import threading
import urllib.parse
from collections.abc import Mapping
from typing import Any

from stream_weaver.core.coercions import (
    dehydrate_aiomanager,
    normalize_aiometadata,
    normalize_aiostreams,
    rehydrate_aiomanager,
    sanitize_manifest_home_catalogs,
)
from stream_weaver.core.crypto import (
    decrypt_envelope,
    decrypt_field,
    derive_sync_token,
    encrypt_envelope,
)
from stream_weaver.core.errors import NetworkError
from stream_weaver.core.instances import InstanceBinding
from stream_weaver.core.result import Err, Ok, Result
from stream_weaver.core.types import EnvMap, JsonDict, ServiceId, ServicePushOutcome
from stream_weaver.effects.http import HttpClientProtocol
from stream_weaver.providers.protocols import ClientSyncProtocol, ConfigServiceProtocol
from stream_weaver.providers.services.clients import NuvioClientSync, StremioClientSync


def _http_err(label: str, action: str, status_code: int, data: Any, url: str) -> Err[NetworkError]:
    if isinstance(data, Mapping) and isinstance(data.get("error"), str):
        err_str = data["error"].strip()
        if err_str.startswith(("<!DOCTYPE", "<html")):
            detail = f"Upstream gateway error (Cloudflare/HTML HTTP {status_code})"
        else:
            detail = err_str[:240]
    else:
        detail = json.dumps(data)[:240]
    return Err(
        NetworkError(
            message=f"[{label}] {action} failed (HTTP {status_code}): {detail}",
            status_code=status_code,
            url=url,
        )
    )


class AIOStreamsService:
    """Manages pulling and pushing AIOStreams configurations."""

    def __init__(self, http_client: HttpClientProtocol) -> None:
        self._http = http_client
        self._discovered_by_binding: dict[tuple[str, str], dict[str, str]] = {}

    @property
    def service_id(self) -> ServiceId:
        return "aiostreams"

    def discovered_secrets(self, binding: InstanceBinding) -> dict[str, str]:
        """Returns any `SECRET_*_ENCRYPTED_PASSWORD` harvested for `binding` during pull/push."""
        return dict(self._discovered_by_binding.get((binding.base_url, binding.uuid), {}))

    @staticmethod
    def _extract_encrypted_password(data: Any) -> str:
        if not isinstance(data, Mapping):
            return ""
        raw_data = data.get("data")
        if isinstance(raw_data, Mapping):
            return str(raw_data.get("encryptedPassword") or "").strip()
        return ""

    def pull_remote(self, binding: InstanceBinding) -> Result[JsonDict]:
        base_url = binding.base_url
        token = base64.b64encode(f"{binding.uuid}:{binding.password}".encode()).decode("ascii")
        url = f"{base_url}/api/v1/user?raw=true"

        match self._http.request_json("GET", url, headers={"Authorization": f"Basic {token}"}):
            case Err() as err:
                return err
            case Ok(resp) if resp.status_code != 200:
                return _http_err("AIOStreams", "Pull", resp.status_code, resp.data, url)
            case Ok(resp):
                enc_pass = self._extract_encrypted_password(resp.data)
                if enc_pass:
                    self._discovered_by_binding[(base_url, binding.uuid)] = {
                        f"SECRET_{binding.prefix}_ENCRYPTED_PASSWORD": enc_pass
                    }
                return normalize_aiostreams(resp.data)

    def push_remote(
        self,
        config: JsonDict,
        binding: InstanceBinding,
        env: EnvMap,
        *,
        create: bool = False,
    ) -> Result[tuple[ServicePushOutcome, JsonDict, dict[str, str]]]:
        _ = env
        base_url = binding.base_url
        uuid = binding.uuid
        password = binding.password
        addon_password = binding.addon_password

        match normalize_aiostreams(config):
            case Err() as err:
                return err
            case Ok(clean_cfg):
                pass

        payload_cfg = dict(clean_cfg)
        if addon_password:
            payload_cfg["addonPassword"] = addon_password

        url = f"{base_url}/api/v1/user"
        if create:
            match self._http.request_json(
                "POST", url, json_body={"config": payload_cfg, "password": password}
            ):
                case Err() as err:
                    return err
                case Ok(resp) if resp.status_code not in (200, 201) or not isinstance(resp.data, dict):
                    return _http_err("AIOStreams", "Create", resp.status_code, resp.data, url)
                case Ok(resp):
                    raw_data = resp.data.get("data")
                    data: dict[str, Any] = raw_data if isinstance(raw_data, dict) else {}
                    new_uuid = str(data.get("uuid", ""))
                    enc_pass = str(data.get("encryptedPassword", ""))
                    manifest_url = f"{base_url}/stremio/{new_uuid}/{enc_pass}/manifest.json"
                    discovered = {f"SECRET_{binding.prefix}_ENCRYPTED_PASSWORD": enc_pass} if enc_pass else {}
                    return Ok(
                        (
                            ServicePushOutcome(
                                service="aiostreams",
                                uuid=new_uuid,
                                created=True,
                                install_url=manifest_url,
                            ),
                            clean_cfg,
                            discovered,
                        )
                    )

        token = base64.b64encode(f"{uuid}:{password}".encode()).decode("ascii")
        match self._http.request_json(
            "PUT",
            url,
            headers={"Authorization": f"Basic {token}"},
            json_body={"config": payload_cfg},
        ):
            case Err() as err:
                return err
            case Ok(resp) if resp.status_code != 200:
                return _http_err("AIOStreams", "Push", resp.status_code, resp.data, url)
            case Ok(resp):
                enc_pass = self._extract_encrypted_password(resp.data)
                if not enc_pass:
                    match self._http.request_json(
                        "GET",
                        f"{url}?raw=true",
                        headers={"Authorization": f"Basic {token}"},
                        timeout=10.0,
                    ):
                        case Ok(get_resp) if get_resp.status_code == 200:
                            enc_pass = self._extract_encrypted_password(get_resp.data)
                        case _:
                            pass
                discovered = (
                    {f"SECRET_{binding.prefix}_ENCRYPTED_PASSWORD": enc_pass}
                    if enc_pass
                    else {}
                )
                if discovered:
                    self._discovered_by_binding[(base_url, uuid)] = dict(discovered)
                return Ok(
                    (
                        ServicePushOutcome(service="aiostreams", uuid=uuid, created=False),
                        clean_cfg,
                        discovered,
                    )
                )


class AIOMetadataService:
    """Manages pulling and pushing AIOMetadata configurations."""

    def __init__(self, http_client: HttpClientProtocol) -> None:
        self._http = http_client

    @property
    def service_id(self) -> ServiceId:
        return "aiometadata"

    def pull_remote(self, binding: InstanceBinding) -> Result[JsonDict]:
        base_url = binding.base_url
        url = f"{base_url}/api/config/load/{binding.uuid}"
        body: JsonDict = {"password": binding.password}
        if binding.addon_password:
            body["addonPassword"] = binding.addon_password

        match self._http.request_json("POST", url, json_body=body):
            case Err() as err:
                return err
            case Ok(resp) if resp.status_code != 200:
                return _http_err("AIOMetadata", "Pull", resp.status_code, resp.data, url)
            case Ok(resp):
                return normalize_aiometadata(resp.data)

    def push_remote(
        self,
        config: JsonDict,
        binding: InstanceBinding,
        env: EnvMap,
        *,
        create: bool = False,
    ) -> Result[tuple[ServicePushOutcome, JsonDict, dict[str, str]]]:
        _ = env
        base_url = binding.base_url
        uuid = binding.uuid

        match normalize_aiometadata(config):
            case Err() as err:
                return err
            case Ok(clean_cfg):
                pass

        body: JsonDict = {
            "config": clean_cfg,
            "password": binding.password,
            "force": True,
        }
        if binding.addon_password:
            body["addonPassword"] = binding.addon_password

        if create:
            url = f"{base_url}/api/config/save"
            match self._http.request_json("POST", url, json_body=body):
                case Err() as err:
                    return err
                case Ok(resp) if resp.status_code not in (200, 201) or not isinstance(resp.data, dict):
                    return _http_err("AIOMetadata", "Create", resp.status_code, resp.data, url)
                case Ok(resp):
                    new_uuid = str(resp.data.get("userUUID", ""))
                    install_url = str(
                        resp.data.get("installUrl")
                        or f"{base_url}/stremio/{new_uuid}/manifest.json"
                    )
                    return Ok(
                        (
                            ServicePushOutcome(
                                service="aiometadata",
                                uuid=new_uuid,
                                created=True,
                                install_url=install_url,
                            ),
                            clean_cfg,
                            {},
                        )
                    )

        url = f"{base_url}/api/config/update/{uuid}"
        match self._http.request_json("PUT", url, json_body=body):
            case Err() as err:
                return err
            case Ok(resp) if resp.status_code != 200:
                return _http_err("AIOMetadata", "Push", resp.status_code, resp.data, url)
            case Ok():
                return Ok(
                    (
                        ServicePushOutcome(service="aiometadata", uuid=uuid, created=False),
                        clean_cfg,
                        {},
                    )
                )


def _norm_addon_url(url: str) -> str:
    return url.strip().removesuffix("/manifest.json").rstrip("/")


def refresh_addon_manifests(http_client: HttpClientProtocol, state: JsonDict) -> JsonDict:
    """Concurrently fetches fresh `manifest.json` for all enabled HTTP(S) addons in AIOManager state."""
    updated = copy.deepcopy(state)
    accounts = updated.get("accounts")
    if not isinstance(accounts, list):
        return updated

    refresh_targets: list[tuple[dict[str, Any], str, str, str]] = []
    unique_urls: list[str] = []
    seen_urls: set[str] = set()

    for acc in accounts:
        if not isinstance(acc, dict) or not isinstance(acc.get("addons"), list):
            continue
        for a in acc["addons"]:
            if not isinstance(a, dict):
                continue
            flags = a.get("flags")
            if isinstance(flags, dict) and not flags.get("enabled", True):
                continue
            raw_mf = a.get("manifest")
            mf_existing: dict[str, Any] = raw_mf if isinstance(raw_mf, dict) else {}
            mid = str(mf_existing.get("id", ""))
            if mid == "com.linvo.cinemeta":
                continue
            t_url = str(a.get("transportUrl", "")).strip().rstrip("/")
            if not t_url.startswith(("http://", "https://")) or "{{" in t_url:
                continue
            m_url = t_url if t_url.endswith("/manifest.json") else f"{t_url}/manifest.json"
            refresh_targets.append((a, mid, _norm_addon_url(t_url), m_url))
            if m_url not in seen_urls:
                seen_urls.add(m_url)
                unique_urls.append(m_url)

    if not unique_urls:
        return updated

    def _fetch_manifest(url: str) -> tuple[str, dict[str, Any] | None]:
        match http_client.request_json("GET", url, timeout=15.0):
            case Ok(resp) if (
                resp.status_code == 200
                and isinstance(resp.data, dict)
                and resp.data.get("id")
            ):
                return url, dict(resp.data)
            case _:
                return url, None

    fetched_by_url: dict[str, dict[str, Any]] = {}
    max_workers = min(6, len(unique_urls))
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
        for url, mf_data in pool.map(_fetch_manifest, unique_urls):
            if mf_data is not None:
                fetched_by_url[url] = mf_data

    for a, mid, norm_url, m_url in refresh_targets:
        raw_fetched = fetched_by_url.get(m_url)
        if raw_fetched is None:
            continue
        mf = sanitize_manifest_home_catalogs(copy.deepcopy(raw_fetched))
        if mid == "com.linvo.cinemeta":
            mf["catalogs"] = []
        a["manifest"] = mf
        ver = str(mf.get("version", "1.0.0"))
        manifest_id = f"{mf['id']}:{ver}"
        a["manifestId"] = manifest_id
        manifests_dict = updated.setdefault("manifests", {})
        if isinstance(manifests_dict, dict):
            manifests_dict[manifest_id] = mf
        addons_sec = updated.get("addons")
        if isinstance(addons_sec, dict) and isinstance(addons_sec.get("savedAddons"), list):
            for sa in addons_sec["savedAddons"]:
                if not isinstance(sa, dict):
                    continue
                sa_mf = sa.get("manifest")
                same_id = isinstance(sa_mf, dict) and sa_mf.get("id") == mf["id"]
                same_url = bool(sa.get("installUrl")) and _norm_addon_url(str(sa["installUrl"])) == norm_url
                if same_id or same_url:
                    sa["manifest"] = copy.deepcopy(mf)
    return updated


class AIOManagerService:
    """Manages pulling, dehydrating, rehydrating, encrypting, and pushing AIOManager state."""

    def __init__(
        self,
        http_client: HttpClientProtocol,
        client_syncers: Mapping[str, ClientSyncProtocol] | None = None,
    ) -> None:
        self._http = http_client
        self._client_syncers = dict(client_syncers or {})

    @property
    def service_id(self) -> ServiceId:
        return "aiomanager"

    def _pull_decrypted_remote_state(
        self,
        binding: InstanceBinding,
        *,
        allow_missing: bool = False,
    ) -> Result[JsonDict | None]:
        base_url = binding.base_url
        uuid = binding.uuid
        password = binding.password
        url = f"{base_url}/api/sync/{uuid}"

        derived_token = derive_sync_token(password)
        res = self._http.request_json("GET", url, headers={"x-sync-password": derived_token})
        match res:
            case Err() as err:
                return err
            case Ok(resp) if resp.status_code == 401:
                match self._http.request_json("GET", url, headers={"x-sync-password": password}):
                    case Err() as err:
                        return err
                    case Ok(resp2):
                        resp = resp2
            case Ok(resp):
                pass

        if allow_missing and resp.status_code == 404:
            return Ok(None)

        if resp.status_code != 200 or not isinstance(resp.data, Mapping):
            return _http_err("AIOManager", "Pull", resp.status_code, resp.data, url)

        match decrypt_envelope(resp.data, password):
            case Err() as err:
                return err
            case Ok(decrypted_state):
                return Ok(decrypted_state)

    def pull_remote(self, binding: InstanceBinding) -> Result[JsonDict]:
        match self._pull_decrypted_remote_state(binding):
            case Err() as err:
                return err
            case Ok(decrypted_state):
                assert decrypted_state is not None
                return dehydrate_aiomanager(decrypted_state)

    def _refresh_manifests(self, state: JsonDict) -> JsonDict:
        """Concurrently fetches fresh `manifest.json` for all enabled HTTP(S) addons in AIOManager."""
        return refresh_addon_manifests(self._http, state)

    def push_remote(
        self,
        config: JsonDict,
        binding: InstanceBinding,
        env: EnvMap,
        *,
        create: bool = False,
    ) -> Result[tuple[ServicePushOutcome, JsonDict, dict[str, str]]]:
        _ = create
        base_url = binding.base_url
        uuid = binding.uuid
        password = binding.password

        match self._pull_decrypted_remote_state(binding, allow_missing=True):
            case Err() as err:
                return err
            case Ok(live_remote_state):
                pass

        rehydrated = rehydrate_aiomanager(config, remote_telemetry=live_remote_state)
        refreshed = self._refresh_manifests(rehydrated)

        match dehydrate_aiomanager(refreshed):
            case Err() as err:
                return err
            case Ok(dehydrated_for_disk):
                pass

        match encrypt_envelope(refreshed, password):
            case Err() as err:
                return err
            case Ok(envelope):
                pass

        derived_token = derive_sync_token(password)
        url = f"{base_url}/api/sync/{uuid}"
        match self._http.request_json(
            "POST", url, headers={"x-sync-password": derived_token}, json_body=envelope
        ):
            case Err() as err:
                return err
            case Ok(resp) if resp.status_code not in (200, 201):
                return _http_err("AIOManager", "Push", resp.status_code, resp.data, url)
            case Ok():
                pass

        salt_b64 = str(refreshed.get("salt") or "")
        synced_summaries: list[str] = []
        discovered_secrets: dict[str, str] = {}

        sync_tasks: list[tuple[ClientSyncProtocol, dict[str, Any], dict[str, Any]]] = []
        accounts = refreshed.get("accounts")
        if isinstance(accounts, list):
            for acc in accounts:
                if not isinstance(acc, dict) or not isinstance(acc.get("connections"), list):
                    continue
                for conn in acc["connections"]:
                    if not isinstance(conn, dict) or not conn.get("enabled", True):
                        continue
                    plat = str(conn.get("platform") or "").lower()
                    syncer = self._client_syncers.get(plat)
                    if syncer is not None:
                        sync_tasks.append((syncer, acc, conn))

        if sync_tasks:
            # Group by (platform, login identity): connections sharing one login run sequentially so a
            # refresh-token rotation can never race; distinct logins / platforms still run in parallel.
            groups: dict[tuple[str, str], list[tuple[ClientSyncProtocol, dict[str, Any], dict[str, Any]]]] = {}
            for task in sync_tasks:
                _, _, conn_item = task
                groups.setdefault(_login_identity(conn_item, password, salt_b64), []).append(task)

            def _run_group(
                group: list[tuple[ClientSyncProtocol, dict[str, Any], dict[str, Any]]],
            ) -> list[Result[tuple[str, dict[str, str]]]]:
                return [
                    syncer_item.sync_account(acc_item, conn_item, password, salt_b64, env)
                    for syncer_item, acc_item, conn_item in group
                ]

            with concurrent.futures.ThreadPoolExecutor(max_workers=len(groups)) as pool:
                for group_results in pool.map(_run_group, groups.values()):
                    for sync_res in group_results:
                        if isinstance(sync_res, Ok):
                            msg, new_secrets = sync_res.value
                            synced_summaries.append(msg)
                            discovered_secrets.update(new_secrets)

        warmed, total = warm_home_catalogs(refreshed, self._http)
        if total > 0:
            synced_summaries.append(f"[warm] Pre-warmed {warmed}/{total} Home catalog rows")

        return Ok(
            (
                ServicePushOutcome(
                    service="aiomanager",
                    uuid=uuid,
                    created=False,
                    synced_clients=tuple(synced_summaries),
                ),
                dehydrated_for_disk,
                discovered_secrets,
            )
        )


def _login_identity(connection: Mapping[str, Any], password: str, salt_b64: str) -> tuple[str, str]:
    """`(platform, identity)` for a client connection — the key under which syncs are serialised."""
    platform = str(connection.get("platform") or "").lower()
    creds = connection.get("credentials")
    if not isinstance(creds, Mapping):
        return platform, str(connection.get("id") or "")
    if platform == "nuvio":
        raw = creds.get("refreshToken") or creds.get("accessToken") or ""
    else:
        raw = creds.get("authKey") or creds.get("accessToken") or ""
    ident = decrypt_field(str(raw), password, salt_b64) if raw else str(connection.get("id") or "")
    return platform, ident


def extract_home_catalog_urls(state: JsonDict) -> list[str]:
    """
    Purely extracts all unique Stremio/Nuvio Home catalog endpoint URLs
    (`/catalog/{type}/{id}.json`) from a rehydrated AIOManager state object.
    """
    rehydrated = rehydrate_aiomanager(state) if "manifests" not in state else state
    seen: set[str] = set()
    urls: list[str] = []

    accounts = rehydrated.get("accounts")
    if not isinstance(accounts, list):
        return urls

    for acc in accounts:
        if not isinstance(acc, dict):
            continue
        addons = acc.get("addons")
        if not isinstance(addons, list):
            continue
        for addon in addons:
            if not isinstance(addon, dict):
                continue
            flags = addon.get("flags")
            if isinstance(flags, dict) and not flags.get("enabled", True):
                continue
            t_url = str(addon.get("transportUrl") or "").strip()
            if not t_url:
                continue
            addon_base = t_url.removesuffix("/manifest.json").rstrip("/")
            mf = addon.get("manifest")
            if not isinstance(mf, dict):
                continue
            catalogs = mf.get("catalogs")
            if not isinstance(catalogs, list):
                continue
            for cat in catalogs:
                if not isinstance(cat, dict):
                    continue
                cat_type = str(cat.get("type") or "").strip()
                cat_id = str(cat.get("id") or "").strip()
                if not cat_type or not cat_id:
                    continue
                extras = cat.get("extra")
                is_home = not isinstance(extras, list) or all(
                    not (isinstance(e, dict) and e.get("isRequired", False)) for e in extras
                )
                if not is_home:
                    continue
                q_type = urllib.parse.quote(cat_type, safe=".:_-")
                q_id = urllib.parse.quote(cat_id, safe=".:_-")
                cat_url = f"{addon_base}/catalog/{q_type}/{q_id}.json"
                if cat_url not in seen:
                    seen.add(cat_url)
                    urls.append(cat_url)
    return urls


def warm_home_catalogs(
    state: JsonDict,
    http_client: HttpClientProtocol,
    *,
    max_workers: int = 8,
) -> tuple[int, int]:
    """
    Concurrently fetches all Home catalog endpoints across enabled addons so server-side
    caches (AIOMetadata / Watchly / AIOStreams) are warm before Nuvio scrolls the Home feed.
    Short-circuits unreachable origins (e.g. Cloudflare 52x) so offline hosts fail fast.
    Returns `(warmed_count, total_count)`.
    """
    urls = extract_home_catalog_urls(state)
    if not urls:
        return 0, 0

    failure_counts: dict[str, int] = {}
    lock = threading.Lock()

    def _record_host_failure(host: str) -> None:
        with lock:
            failure_counts[host] = failure_counts.get(host, 0) + 1

    def _is_host_dead(host: str) -> bool:
        with lock:
            return failure_counts.get(host, 0) >= 2

    def _fetch_one(url: str) -> bool:
        host = urllib.parse.urlsplit(url).netloc
        if _is_host_dead(host):
            return False
        match http_client.request_json("GET", url, timeout=8.0):
            case Ok(resp) if resp.status_code == 200 and isinstance(resp.data, dict):
                return isinstance(resp.data.get("metas"), list)
            case Ok(resp) if resp.status_code >= 520:
                _record_host_failure(host)
                return False
            case Err():
                _record_host_failure(host)
                return False
            case _:
                return False

    warmed = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
        for ok in pool.map(_fetch_one, urls):
            if ok:
                warmed += 1
    return warmed, len(urls)


def build_config_services(
    http_client: HttpClientProtocol,
) -> dict[ServiceId, ConfigServiceProtocol]:
    """Constructs the default dictionary of `ConfigServiceProtocol` handlers."""
    nuvio = NuvioClientSync(http_client)
    stremio = StremioClientSync(http_client)
    client_syncers: dict[str, ClientSyncProtocol] = {
        nuvio.platform_id: nuvio,
        stremio.platform_id: stremio,
    }
    aiostreams = AIOStreamsService(http_client)
    aiometadata = AIOMetadataService(http_client)
    aiomanager = AIOManagerService(http_client, client_syncers=client_syncers)
    return {
        aiostreams.service_id: aiostreams,
        aiometadata.service_id: aiometadata,
        aiomanager.service_id: aiomanager,
    }
