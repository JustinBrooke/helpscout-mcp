#!/usr/bin/env node

/**
 * HelpScout MCP Server
 *
 * Gives any AI agent full control over a HelpScout inbox via MCP (Model Context Protocol).
 * Works with Hermes Agent, Claude Desktop, Cursor, or any MCP-compatible client.
 *
 * 10 tools:
 *   list_conversations, get_conversation, reply_to_conversation, add_note,
 *   close_conversation, mark_as_spam, delete_conversation, update_conversation,
 *   tag_conversation, search_conversations
 *
 * Auth: HelpScout OAuth2 Client Credentials flow.
 * Token auto-refreshes when expired (48-hour TTL).
 *
 * Environment variables required:
 *   HELPSCOUT_CLIENT_ID      — Your HelpScout app Client ID
 *   HELPSCOUT_CLIENT_SECRET   — Your HelpScout app Client Secret
 *   HELPSCOUT_MAILBOX_ID     — (optional) Filter to a specific mailbox
 *
 * Built by AgentSkills.ai | https://agentskills.ai
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// ---------------------------------------------------------------------------
// OAuth2 token management
// ---------------------------------------------------------------------------

let cachedToken = null;
let tokenExpiresAt = 0;

async function getAccessToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 60_000) {
    return cachedToken;
  }

  const res = await fetch("https://api.helpscout.net/v2/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: process.env.HELPSCOUT_CLIENT_ID,
      client_secret: process.env.HELPSCOUT_CLIENT_SECRET,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HelpScout OAuth failed (${res.status}): ${text}`);
  }

  const data = await res.json();
  cachedToken = data.access_token;
  tokenExpiresAt = Date.now() + data.expires_in * 1000;
  return cachedToken;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

async function hsGet(path, params = {}) {
  const token = await getAccessToken();
  const url = new URL(`https://api.helpscout.net${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
  }
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HelpScout GET ${path} failed (${res.status}): ${text}`);
  }
  return res.json();
}

async function hsPost(path, body) {
  const token = await getAccessToken();
  const res = await fetch(`https://api.helpscout.net${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HelpScout POST ${path} failed (${res.status}): ${text}`);
  }
  return { status: res.status, resourceId: res.headers.get("Resource-Id") };
}

async function hsPatch(path, operations) {
  const token = await getAccessToken();
  const res = await fetch(`https://api.helpscout.net${path}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(operations),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HelpScout PATCH ${path} failed (${res.status}): ${text}`);
  }
  return { status: res.status };
}

async function hsDelete(path) {
  const token = await getAccessToken();
  const res = await fetch(`https://api.helpscout.net${path}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HelpScout DELETE ${path} failed (${res.status}): ${text}`);
  }
  return { status: res.status };
}

// ---------------------------------------------------------------------------
// MCP Server
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: "helpscout",
  version: "1.0.0",
});

// ---- list_conversations ----
server.tool(
  "list_conversations",
  "List conversations in the HelpScout inbox. Returns subject, status, customer email, and conversation ID. Use status filter to find active, closed, pending, or spam conversations.",
  {
    status: z
      .enum(["active", "all", "closed", "open", "pending", "spam"])
      .optional()
      .describe("Filter by status. Defaults to active."),
    tag: z.string().optional().describe("Filter by tag name."),
    page: z
      .number()
      .optional()
      .describe("Page number for pagination. Defaults to 1."),
    query: z
      .string()
      .optional()
      .describe(
        'HelpScout search query. Example: (subject:"zoom") or (email:"spammer@example.com")'
      ),
    sortField: z
      .enum(["createdAt", "modifiedAt", "subject", "number"])
      .optional()
      .describe("Sort field. Defaults to createdAt."),
    sortOrder: z
      .enum(["asc", "desc"])
      .optional()
      .describe("Sort order. Defaults to desc."),
  },
  async (params) => {
    const mailbox = process.env.HELPSCOUT_MAILBOX_ID;
    const data = await hsGet("/v2/conversations", {
      status: params.status,
      tag: params.tag,
      page: params.page,
      query: params.query,
      sortField: params.sortField,
      sortOrder: params.sortOrder,
      mailbox: mailbox,
      embed: "threads",
    });

    const convos = data._embedded?.conversations || [];
    const summary = convos.map((c) => ({
      id: c.id,
      number: c.number,
      subject: c.subject,
      status: c.status,
      customer:
        c.primaryCustomer?.email || c.primaryCustomer?.first || "unknown",
      createdAt: c.createdAt,
      threadCount: c.threads,
      tags: (c.tags || []).map((t) => t.tag),
      preview: c.preview,
    }));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            { conversations: summary, page: data.page },
            null,
            2
          ),
        },
      ],
    };
  }
);

// ---- get_conversation ----
server.tool(
  "get_conversation",
  "Get full details of a single conversation including all threads (messages). Use this to read the full email chain before replying.",
  {
    conversationId: z.number().describe("The HelpScout conversation ID."),
  },
  async ({ conversationId }) => {
    const [convo, threadsData] = await Promise.all([
      hsGet(`/v2/conversations/${conversationId}`),
      hsGet(`/v2/conversations/${conversationId}/threads`),
    ]);

    const threads = (threadsData._embedded?.threads || []).map((t) => ({
      id: t.id,
      type: t.type,
      state: t.state,
      body: t.body?.replace(/<[^>]+>/g, "") || "",
      createdBy: t.createdBy?.email || t.createdBy?.first || "system",
      createdAt: t.createdAt,
    }));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              id: convo.id,
              number: convo.number,
              subject: convo.subject,
              status: convo.status,
              customer:
                convo.primaryCustomer?.email ||
                convo.primaryCustomer?.first ||
                "unknown",
              customerId: convo.primaryCustomer?.id,
              mailboxId: convo.mailboxId,
              createdAt: convo.createdAt,
              tags: (convo.tags || []).map((t) => t.tag),
              threads: threads,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

// ---- reply_to_conversation ----
server.tool(
  "reply_to_conversation",
  "Send a reply to a customer on a conversation. The reply is sent as an email to the customer.",
  {
    conversationId: z.number().describe("The HelpScout conversation ID."),
    customerId: z
      .number()
      .describe(
        "The customer ID (get this from get_conversation primaryCustomer)."
      ),
    text: z.string().describe("The reply text to send to the customer."),
    status: z
      .enum(["active", "closed", "pending"])
      .optional()
      .describe(
        "Set conversation status after reply. Use closed to close after replying."
      ),
    draft: z
      .boolean()
      .optional()
      .describe(
        "If true, saves as draft instead of sending. Defaults to false."
      ),
  },
  async ({ conversationId, customerId, text, status, draft }) => {
    const body = {
      customer: { id: customerId },
      text: text,
    };
    if (status) body.status = status;
    if (draft !== undefined) body.draft = draft;

    const result = await hsPost(
      `/v2/conversations/${conversationId}/reply`,
      body
    );
    return {
      content: [
        {
          type: "text",
          text: `Reply sent successfully on conversation ${conversationId}. Thread ID: ${result.resourceId}`,
        },
      ],
    };
  }
);

// ---- add_note ----
server.tool(
  "add_note",
  "Add a private note to a conversation. Notes are internal only and not visible to the customer.",
  {
    conversationId: z.number().describe("The HelpScout conversation ID."),
    text: z.string().describe("The note text (internal, not sent to customer)."),
  },
  async ({ conversationId, text }) => {
    const result = await hsPost(
      `/v2/conversations/${conversationId}/notes`,
      { text }
    );
    return {
      content: [
        {
          type: "text",
          text: `Note added to conversation ${conversationId}. Thread ID: ${result.resourceId}`,
        },
      ],
    };
  }
);

// ---- close_conversation ----
server.tool(
  "close_conversation",
  "Close a conversation. Use this for resolved tickets or spam cleanup.",
  {
    conversationId: z.number().describe("The HelpScout conversation ID."),
  },
  async ({ conversationId }) => {
    await hsPatch(`/v2/conversations/${conversationId}`, {
      op: "replace",
      path: "/status",
      value: "closed",
    });
    return {
      content: [
        {
          type: "text",
          text: `Conversation ${conversationId} closed successfully.`,
        },
      ],
    };
  }
);

// ---- mark_as_spam ----
server.tool(
  "mark_as_spam",
  "Mark a conversation as spam. Use this for cold emails, sales pitches, and other unsolicited messages.",
  {
    conversationId: z.number().describe("The HelpScout conversation ID."),
  },
  async ({ conversationId }) => {
    await hsPatch(`/v2/conversations/${conversationId}`, {
      op: "replace",
      path: "/status",
      value: "spam",
    });
    return {
      content: [
        {
          type: "text",
          text: `Conversation ${conversationId} marked as spam.`,
        },
      ],
    };
  }
);

// ---- delete_conversation ----
server.tool(
  "delete_conversation",
  "Permanently delete a conversation. This cannot be undone. Use close_conversation or mark_as_spam instead unless permanent deletion is specifically requested.",
  {
    conversationId: z.number().describe("The HelpScout conversation ID."),
  },
  async ({ conversationId }) => {
    await hsDelete(`/v2/conversations/${conversationId}`);
    return {
      content: [
        {
          type: "text",
          text: `Conversation ${conversationId} permanently deleted.`,
        },
      ],
    };
  }
);

// ---- update_conversation ----
server.tool(
  "update_conversation",
  "Update conversation properties: change subject, reassign, or change status.",
  {
    conversationId: z.number().describe("The HelpScout conversation ID."),
    op: z
      .enum(["replace", "remove"])
      .describe("JSONPatch operation type."),
    path: z
      .enum(["/subject", "/status", "/assignTo", "/mailboxId"])
      .describe("The field to update."),
    value: z
      .string()
      .optional()
      .describe(
        'The new value. For /status: active, closed, open, pending, spam. Not needed for "remove" op.'
      ),
  },
  async ({ conversationId, op, path, value }) => {
    const patch = { op, path };
    if (value !== undefined) patch.value = value;
    await hsPatch(`/v2/conversations/${conversationId}`, patch);
    return {
      content: [
        {
          type: "text",
          text: `Conversation ${conversationId} updated: ${op} ${path}${value ? " = " + value : ""}.`,
        },
      ],
    };
  }
);

// ---- tag_conversation ----
server.tool(
  "tag_conversation",
  "Add or replace tags on a conversation. Useful for categorization and filtering.",
  {
    conversationId: z.number().describe("The HelpScout conversation ID."),
    tags: z
      .array(z.string())
      .describe("Array of tag names to apply to the conversation."),
  },
  async ({ conversationId, tags }) => {
    const token = await getAccessToken();
    const res = await fetch(
      `https://api.helpscout.net/v2/conversations/${conversationId}/tags`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tags }),
      }
    );
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Tag update failed (${res.status}): ${text}`);
    }
    return {
      content: [
        {
          type: "text",
          text: `Tags updated on conversation ${conversationId}: ${tags.join(", ")}`,
        },
      ],
    };
  }
);

// ---- search_conversations ----
server.tool(
  "search_conversations",
  "Search conversations using HelpScout query syntax. Useful for finding specific tickets by subject, email, tag, or custom field.",
  {
    query: z
      .string()
      .describe(
        'HelpScout search query. Examples: (subject:"zoom meeting"), (email:"newsletter@"), (tag:"spam"), (status:"active" AND subject:"refund")'
      ),
    page: z.number().optional().describe("Page number. Defaults to 1."),
  },
  async ({ query, page }) => {
    const data = await hsGet("/v2/search/conversations", {
      query,
      page,
    });

    const results = (data._embedded?.conversations || []).map((c) => ({
      id: c.id,
      number: c.number,
      subject: c.subject,
      status: c.status,
      preview: c.preview,
      customerEmail: c.customerEmail,
      mailboxId: c.mailboxId,
      createdAt: c.createdAt,
    }));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ results, page: data.page }, null, 2),
        },
      ],
    };
  }
);

// ---------------------------------------------------------------------------
// Start server
// ---------------------------------------------------------------------------

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("HelpScout MCP server failed to start:", err);
  process.exit(1);
});
