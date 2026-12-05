---
layout: home
hero:
  name: Notify Flow
  tagline: Self-hosted transactional email over plain SMTP for Cloudflare Workers, with opt-in Web Push
  actions:
    - { theme: brand, text: Get started, link: /getting-started }
    - { theme: alt, text: API Reference, link: /api-reference }
    - { theme: alt, text: GitHub, link: https://github.com/yintong-zhou/notify-flow }
---

## Why Notify Flow

<!--@include: ../README.md#why-->

## How it works

<!--@include: ../README.md#how-it-works-->

## Your own instance

Notify Flow is not a hosted service, and there is no shared instance to sign up for. Each person or team deploys their own copy to their own Cloudflare account, connects their own SMTP mailbox, and calls it from their backends. [Getting started](/getting-started) walks through the deploy, or the [AI integration prompt](/ai-integration-prompt) lets a coding agent do it with you. In the examples below, `NOTIFY_FLOW_URL` is the URL of your Worker.

## Send your first email

```bash
curl -X POST "$NOTIFY_FLOW_URL/v1/email/send" \
  -H "Authorization: Bearer $NOTIFY_FLOW_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: welcome:user-123" \
  -d '{ "template": "welcome", "to": "jane.doe@example.com",
        "variables": { "appName": "Acme", "name": "Jane" } }'
```

The response is `{"id":"msg_…","status":"submitted"}`: the SMTP server accepted the message.

## Notify a user's devices

Web Push is opt-in. Once the operator enables it for your client and the user's browser is registered, one call reaches all of that user's devices, even when your app is closed:

```bash
curl -X POST "$NOTIFY_FLOW_URL/v1/push/send" \
  -H "Authorization: Bearer $NOTIFY_FLOW_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: msg:42:9871" \
  -d '{ "user_id": "u_123", "template": "new-message", "tag": "chat-42", "url": "/chat/42",
        "variables": { "appName": "Acme", "sender": "Jane" } }'
```

The response is `{"id":"psh_…","status":"submitted","devices":2}`: two devices' push services accepted it. The user sees the built-in template's text, "You received a notification from Jane": a push never carries user-written text. The [Web Push guide](/web-app-integration-push) covers the browser, service worker and backend code.
