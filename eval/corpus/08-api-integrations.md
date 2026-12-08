# API and Integrations

> Fictional product. Fernhollow Systems and the GC-7 do not exist; this handbook was written as
> sample data for docs-chat's retrieval evaluation.

## Local REST API

The hub serves a REST API on your local network at port 8088. It is available on every plan and
works without internet access. Requests need a bearer token, which you create in the app under
**Settings > Local API > New token**. Tokens can be read-only or read-write.

Useful endpoints:

- `GET /v1/zones` lists zones with their latest moisture readings.
- `POST /v1/zones/{id}/run` starts a zone for a given number of minutes.
- `POST /v1/zones/{id}/stop` stops a running zone.
- `GET /v1/climate` returns the latest climate probe readings.

## Rate limits

The local API accepts 60 requests per minute per token. Requests above the limit get HTTP 429 with
a `Retry-After` header. Polling more often than once a minute gains nothing: sensor pods only
report every five minutes.

## Cloud API

The cloud API, available on the Estate plan, covers every controller on the account and adds
history queries. It uses the same endpoint layout under `https://api.fernhollow.example/v1` and the
same token types.

## Webhooks

The hub can send an HTTP POST to a URL of your choice when an event happens, such as a zone
starting or stopping, an alarm, or an error code. Each request carries an
`X-Fernhollow-Signature` header, an HMAC-SHA256 of the body made with the webhook's secret, so
your server can verify that it came from your hub. Failed deliveries are retried three times with
increasing delays.

## MQTT bridge

For home-automation systems, the hub can publish readings to an MQTT broker on your network. Topics
follow the pattern `fernhollow/<hub-id>/<zone>/<reading>`. The bridge is read-only: it does not
accept commands over MQTT.

## Home Assistant

A community-maintained Home Assistant integration uses the local REST API. Fernhollow does not
provide support for it, but it is listed in the app's integrations page.
