# HelpScout MCP Server

Give your AI agent full control over your HelpScout inbox.

Built by [AgentSkills.ai](https://agentskills.ai). Featured in [Build Notes #009](https://agentskills.ai/build-notes).

## What It Does

10 tools that let any MCP-compatible AI agent manage HelpScout conversations:

| Tool | What it does |
|------|-------------|
| `list_conversations` | List inbox conversations with filters (status, tag, search) |
| `get_conversation` | Read the full email thread on a conversation |
| `reply_to_conversation` | Send a reply to a customer |
| `add_note` | Add a private internal note |
| `close_conversation` | Close a resolved ticket |
| `mark_as_spam` | Mark a conversation as spam |
| `delete_conversation` | Permanently delete a conversation |
| `update_conversation` | Change subject, status, or assignment |
| `tag_conversation` | Add or replace tags |
| `search_conversations` | Search by subject, email, tag, or custom query |

## Works With

- **Hermes Agent** (what we use, recommended)
- **Claude Desktop** (via MCP config)
- **Cursor** (via MCP config)
- Any MCP-compatible client that supports stdio transport

## Setup

### 1. Get HelpScout API Credentials

Go to HelpScout > Your Profile > My Apps > Create My App.

Set the **Redirection URL** to `https://localhost` (it won't be used, but HelpScout requires it).

Copy your **App ID** (Client ID) and **App Secret** (Client Secret).

### 2. Clone and Install

```bash
git clone https://github.com/JustinBrooke/helpscout-mcp.git
cd helpscout-mcp
npm install
```

### 3. Configure Environment

```bash
cp .env.example .env
# Edit .env with your HelpScout credentials
```

### 4. Connect to Your AI Agent

#### Hermes Agent

Add this to your `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  helpscout:
    command: "node"
    args: ["/path/to/helpscout-mcp/index.js"]
    env:
      HELPSCOUT_CLIENT_ID: "your_client_id"
      HELPSCOUT_CLIENT_SECRET: "your_client_secret"
    timeout: 30
```

Then restart Hermes:

```bash
sudo /home/hermes/.local/bin/hermes gateway restart --system
```

#### Claude Desktop

Add this to your Claude Desktop MCP config (`~/Library/Application Support/Claude/claude_desktop_config.json` on Mac):

```json
{
  "mcpServers": {
    "helpscout": {
      "command": "node",
      "args": ["/path/to/helpscout-mcp/index.js"],
      "env": {
        "HELPSCOUT_CLIENT_ID": "your_client_id",
        "HELPSCOUT_CLIENT_SECRET": "your_client_secret"
      }
    }
  }
}
```

### 5. Test It

Ask your agent: "List the 5 most recent active conversations in HelpScout"

If it returns real ticket data, you're live.

## Building a Support Agent

The MCP server gives your agent the tools. You still need a skill/prompt that tells the agent HOW to use them. Here's the framework we use:

**Three autonomy levels:**

1. **AUTO** (no permission needed): Close junk mail (Zoom reminders, calendar notifications, out-of-office replies). Mark cold sales pitches as spam. Add tags for categorization.

2. **ASK FIRST** (draft, then wait for human approval): Reply to real customer tickets. Close real customer conversations. Delete anything.

3. **NEVER** (always escalate to a human): Process refunds. Handle legal threats or chargebacks. Grant or revoke account access.

The full skill file template and autonomy rules are covered in Build Notes #009.

## How It Works

- Uses HelpScout's Mailbox API v2 with OAuth2 Client Credentials
- Tokens auto-refresh (48-hour TTL, refreshes 1 minute before expiry)
- Runs as a stdio MCP server (your agent spawns it as a subprocess)
- No external dependencies beyond the official MCP SDK
- Credentials never leave your machine

## Requirements

- Node.js 18+
- HelpScout account with API access
- An MCP-compatible AI agent

## License

MIT. Built by AgentSkills.ai.
