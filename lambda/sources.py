"""Where the odometer of a car, and the energy of its last charge, come from
when an event asks for them: Home Assistant or an MQTT broker. One request of the
user is one reading; nothing is polled.

Home Assistant: GET <url>/api/states/<entity> with a long-lived access token;
the state is the number, its unit the attribute unit_of_measurement (km or
mi) unless the car's settings name one. The energy is another entity, in Wh,
kWh or MWh; its history (GET <url>/api/history/period) gives the charges of
the last days, one from each reset of the counter to the next.

MQTT (3.1.1, mqtt://host[:1883] or mqtts://host[:8883]): the function
connects, subscribes to the topic and takes its retained message, which the
broker sends at once; a topic without one gives nothing. The message is a
number, or JSON with the number under json_key (a.b.c for nested objects).
The energy is another topic, in kWh.

Both are reached from the Lambda over the Internet: an address that resolves
to a private, loopback or link-local IP is refused, so that a setting can not
make the function call into AWS or itself.
"""

import ipaddress
import json
import socket
import ssl
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

KM_PER_MILE = 1.609344
TIMEOUT = 8
UNITS = ("auto", "km", "mi")
# Home Assistant keeps 10 days of history unless told otherwise.
HISTORY_DAYS = 10
SESSIONS_MAX = 5


class SourceError(Exception):
    """The source answered nothing usable: detail says what, in English."""


# Addresses ---------------------------------------------------------------------------

def public_addresses(host, port):
    """The addresses of host, all of them public, or SourceError."""
    try:
        found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise SourceError("host not found") from None
    addresses = []
    for family, _, _, _, address in found:
        ip = ipaddress.ip_address(address[0])
        if not ip.is_global:
            raise SourceError("address not public")
        if address[0] not in addresses:
            addresses.append(address[0])
    return addresses


def check_url(url, schemes):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in schemes or not parts.hostname or parts.username or parts.password:
        raise SourceError("bad address")
    return parts


def km(value, unit):
    if unit == "mi":
        return round(value * KM_PER_MILE)
    return round(value)


def number_of(text):
    try:
        value = float(str(text).strip().replace(",", "."))
    except (TypeError, ValueError):
        raise SourceError("not a number") from None
    if value != value or value < 0 or value > 10_000_000:
        raise SourceError("not a number")
    return value


def unit_of(setting, reported):
    if setting in ("km", "mi"):
        return setting
    reported = str(reported or "").strip().lower()
    if reported in ("mi", "mile", "miles"):
        return "mi"
    return "km"


def kwh(value, unit):
    """Energy in kWh. Another unit (a battery in %, a power in kW) is the
    wrong sensor, not a number to fill in."""
    unit = str(unit or "").strip().lower()
    if unit not in ("", "kwh", "wh", "mwh"):
        raise SourceError("not energy")
    return round(value * {"wh": 0.001, "mwh": 1000}.get(unit, 1), 2)


# Home Assistant ----------------------------------------------------------------------

def home_assistant(source, secret):
    """{"km", "at", "cached"} from the state of the odometer's entity."""
    value, unit, at = entity_state(source, secret, source["entity"])
    return {"km": km(value, unit_of(source.get("unit"), unit)), "at": at, "cached": False}


def home_assistant_charge(source, secret):
    """{"kwh", "at", "cached"} from the state of the charge's entity, and
    "sessions", the last charges, when its history tells them."""
    value, unit, at = entity_state(source, secret, source["charge_entity"])
    reading = {"kwh": kwh(value, unit), "at": at, "cached": False}
    try:
        found = charge_sessions(entity_history(source, secret, source["charge_entity"]), unit)
    except SourceError:
        # An entity left out of the recorder still has its state.
        found = []
    return {**reading, "sessions": found} if found else reading


def charge_sessions(states, unit):
    """The charges in the history of a counter that starts again with each of
    them, the newest first: {"kwh", "start", "at"}, at being the last growth.
    The one before the history began has no start; when it did not grow since,
    its time is unknown and it is left out."""
    found, peak, start, at = [], None, "", ""

    def close():
        if at and kwh(peak, unit) > 0:
            found.append({"kwh": kwh(peak, unit), "start": start, "at": at})

    for state in states:
        try:
            value = number_of(state.get("state"))
        except SourceError:
            continue  # unknown, unavailable
        when = utc(state.get("last_changed") or state.get("last_updated"))
        if peak is None:
            peak = value
        elif value < peak * 0.95:
            # A smaller step back is a correction, not a new charge.
            close()
            peak, start, at = value, when if value else "", when if value else ""
        elif value > peak:
            start = start or (when if not peak else "")
            peak, at = value, when
    close()
    return found[::-1][:SESSIONS_MAX]


def utc(text):
    try:
        moment = datetime.fromisoformat(str(text))
    except ValueError:
        return ""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def entity_history(source, secret, entity):
    """The states of an entity over the last days, the oldest first."""
    end = datetime.now(timezone.utc)
    stamp = "%Y-%m-%dT%H:%M:%SZ"
    query = urllib.parse.urlencode({"filter_entity_id": entity, "end_time": end.strftime(stamp)})
    path = "/api/history/period/" + urllib.parse.quote((end - timedelta(days=HISTORY_DAYS)).strftime(stamp))
    answer = ask(source, secret, f"{path}?{query}&minimal_response&no_attributes")
    states = answer[0] if isinstance(answer, list) and answer else []
    return [state for state in states if isinstance(state, dict)] if isinstance(states, list) else []


def entity_state(source, secret, entity):
    """(number, unit, time) of an entity."""
    state = ask(source, secret, "/api/states/" + urllib.parse.quote(entity))
    if not isinstance(state, dict) or state.get("state") in (None, "unknown", "unavailable"):
        raise SourceError("no value")
    value = number_of(state["state"])
    at = str(state.get("last_reported") or state.get("last_updated") or state.get("last_changed") or "")
    return value, (state.get("attributes") or {}).get("unit_of_measurement"), at[:19] + "Z" if at else ""


def ask(source, secret, path):
    """The JSON Home Assistant answers to a GET of path."""
    parts = check_url(source["url"], ("https", "http"))
    public_addresses(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80))
    url = source["url"].rstrip("/") + path
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + secret.get("token", ""), "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as answer:
            return json.loads(answer.read() or b"{}")
    except urllib.error.HTTPError as exc:
        raise SourceError(refusal(exc)) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise SourceError("not reachable") from None
    except ValueError:
        raise SourceError("not JSON") from None


def refusal(exc):
    """What an HTTP error of Home Assistant means. A 403 is not about the
    token: Home Assistant answers it to an address it banned after failed
    sign-ins (ip_ban, ip_bans.yaml), and a Cloudflare in front of it to a
    request its rules stop, with a page of its own."""
    try:
        body = exc.read(4000).decode("utf-8", "replace").lower()
    except Exception:
        body = ""
    finally:
        exc.close()
    if exc.code == 401:
        return "token refused"
    if exc.code == 404:
        return "no such entity"
    if exc.code == 403:
        return "blocked by Cloudflare" if "cloudflare" in body else "address banned"
    return f"answered {exc.code}"


# MQTT --------------------------------------------------------------------------------

def mqtt(source, secret):
    """{"km", "at", "cached"} from the retained message of the odometer's
    topic."""
    value = topic_value(source, secret, source["topic"], source.get("json_key", ""))
    return {"km": km(value, unit_of(source.get("unit"), "")), "at": "", "cached": True}


def mqtt_charge(source, secret):
    """{"kwh", "at", "cached"} from the retained message of the charge's
    topic."""
    value = topic_value(source, secret, source["charge_topic"], source.get("charge_json_key", ""))
    return {"kwh": kwh(value, ""), "at": "", "cached": True}


def topic_value(source, secret, topic, key):
    """The number in the retained message of a topic."""
    parts = check_url(source["url"], ("mqtt", "mqtts"))
    port = parts.port or (8883 if parts.scheme == "mqtts" else 1883)
    addresses = public_addresses(parts.hostname, port)
    payload = retained(parts.hostname, addresses, port, parts.scheme == "mqtts", topic,
                       source.get("username", ""), secret.get("password", ""))
    text = payload.decode("utf-8", "replace").strip()
    if key:
        try:
            value = json.loads(text)
        except ValueError:
            raise SourceError("not JSON") from None
        for step in key.split("."):
            if not isinstance(value, dict) or step not in value:
                raise SourceError("no such key")
            value = value[step]
        text = value
    return number_of(text)


def packet(kind, body):
    """An MQTT packet: the type byte, the remaining length, the body."""
    size, length = len(body), b""
    while True:
        byte, size = size % 128, size // 128
        length += bytes([byte | (0x80 if size else 0)])
        if not size:
            return bytes([kind]) + length + body


def text_field(value):
    data = value.encode("utf-8")
    return struct.pack("!H", len(data)) + data


def read_packet(conn):
    head = read_exactly(conn, 1)[0]
    size, shift = 0, 0
    while True:
        byte = read_exactly(conn, 1)[0]
        size += (byte & 0x7F) << shift
        shift += 7
        if not byte & 0x80:
            break
        if shift > 21:
            raise SourceError("bad answer")
    return head, read_exactly(conn, size) if size else b""


def read_exactly(conn, count):
    data = b""
    while len(data) < count:
        chunk = conn.recv(count - len(data))
        if not chunk:
            raise SourceError("connection closed")
        data += chunk
    return data


def tls_context():
    """The certificate of the broker is checked, and TLS 1.2 is the oldest
    taken."""
    context = ssl.create_default_context()
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    return context


def connect_any(addresses, port):
    """A connection to the first address that takes one (a broker may not
    listen on all, IPv6 for one)."""
    for address in addresses:
        try:
            return socket.create_connection((address, port), timeout=TIMEOUT)
        except OSError:
            continue
    raise SourceError("not reachable")


def retained(host, addresses, port, tls, topic, username, password):
    flags = 0x02 | (0x80 if username else 0) | (0x40 if username and password else 0)
    client = "cars-" + str(int(time.time() * 1000))[-10:]
    connect = text_field("MQTT") + bytes([4, flags]) + struct.pack("!H", 30) + text_field(client)
    if username:
        connect += text_field(username)
        if password:
            connect += text_field(password)
    conn = connect_any(addresses, port)
    deadline = time.time() + TIMEOUT
    try:
        if tls:
            conn = tls_context().wrap_socket(conn, server_hostname=host)
        conn.sendall(packet(0x10, connect))
        head, body = read_packet(conn)
        if head >> 4 != 2 or len(body) < 2:
            raise SourceError("bad answer")
        if body[1]:
            raise SourceError("login refused" if body[1] in (4, 5) else f"refused ({body[1]})")
        conn.sendall(packet(0x82, struct.pack("!H", 1) + text_field(topic) + b"\x00"))
        while time.time() < deadline:
            head, body = read_packet(conn)
            if head >> 4 != 3:
                continue
            length = struct.unpack("!H", body[:2])[0]
            name = body[2:2 + length].decode("utf-8", "replace")
            rest = body[2 + length:]
            if (head >> 1) & 0x03:
                rest = rest[2:]
            if name == topic:
                conn.sendall(b"\xe0\x00")
                return rest
        raise SourceError("no retained message")
    except (socket.timeout, TimeoutError):
        raise SourceError("no retained message") from None
    except ssl.SSLCertVerificationError:
        raise SourceError("certificate not trusted") from None
    except ssl.SSLError:
        raise SourceError("TLS failed") from None
    except OSError:
        raise SourceError("connection closed") from None
    finally:
        conn.close()
