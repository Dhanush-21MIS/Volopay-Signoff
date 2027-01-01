import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  createProposal,
  deleteProposal,
  getProposalById,
  getProposalBySlug,
  listProposals,
  submitClientDecision,
  updateProposal,
  usingSupabase,
} from './db.js';
import { buildMcpServer } from './mcp.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');

app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '2mb' }));

function getBaseUrl(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

// ---------------------------------------------------------------------------
// Remote MCP Endpoint (Streamable HTTP, stateless for easy cloud hosting)
// Mounted at both /mcp and /api/mcp for convenience
// ---------------------------------------------------------------------------
async function handleMcpRequest(req, res) {
  const baseUrl = getBaseUrl(req);
  const server = buildMcpServer(baseUrl);

  try {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('MCP request error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: 'Internal MCP server error',
        },
        id: null,
      });
    }
  }
}

app.post('/mcp', handleMcpRequest);
app.post('/api/mcp', handleMcpRequest);

function handleMcpMethodNotAllowed(_req, res) {
  res.status(405).json({
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message: 'Method not allowed. Use HTTP POST for stateless MCP Streamable HTTP.',
    },
    id: null,
  });
}

app.get('/mcp', handleMcpMethodNotAllowed);
app.delete('/mcp', handleMcpMethodNotAllowed);
app.get('/api/mcp', handleMcpMethodNotAllowed);
app.delete('/api/mcp', handleMcpMethodNotAllowed);

// ---------------------------------------------------------------------------
// Health & Meta API
// ---------------------------------------------------------------------------
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'SignOff — Zero-AI Client Proposal Portal',
    database: usingSupabase ? 'supabase' : 'local-json-fallback',
    ai_inside_app: false,
    mcp_url: `${getBaseUrl(req)}/api/mcp`,
  });
});

// ---------------------------------------------------------------------------
// Proposals REST API (Owner Dashboard & Editor)
// ---------------------------------------------------------------------------
app.get('/api/proposals', async (req, res) => {
  try {
    const proposals = await listProposals({ status: req.query.status });
    res.json({
      proposals,
      database: usingSupabase ? 'supabase' : 'local-json-fallback',
    });
  } catch (err) {
    console.error('GET /api/proposals error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/proposals', async (req, res) => {
  try {
    const created = await createProposal(req.body || {});
    res.status(201).json(created);
  } catch (err) {
    console.error('POST /api/proposals error:', err);
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/proposals/:id', async (req, res) => {
  try {
    const proposal = await getProposalById(req.params.id);
    if (!proposal) return res.status(404).json({ error: 'Proposal not found' });
    res.json(proposal);
  } catch (err) {
    console.error('GET /api/proposals/:id error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/proposals/:id', async (req, res) => {
  try {
    const updated = await updateProposal(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Proposal not found' });
    res.json(updated);
  } catch (err) {
    console.error('PUT /api/proposals/:id error:', err);
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/proposals/:id', async (req, res) => {
  try {
    const deleted = await deleteProposal(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Proposal not found' });
    res.json({ deleted: true });
  } catch (err) {
    console.error('DELETE /api/proposals/:id error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Public Client Proposal API
// ---------------------------------------------------------------------------
app.get('/api/public/:slug', async (req, res) => {
  try {
    const incrementView = req.query.preview !== '1';
    const proposal = await getProposalBySlug(req.params.slug, { incrementView });
    if (!proposal) return res.status(404).json({ error: 'Proposal not found' });
    res.json(proposal);
  } catch (err) {
    console.error('GET /api/public/:slug error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/public/:slug/respond', async (req, res) => {
  try {
    const { action, name, email, note } = req.body || {};
    if (action !== 'approve' && action !== 'request_changes') {
      return res.status(400).json({ error: 'Invalid action. Use "approve" or "request_changes".' });
    }
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Please enter your name.' });
    }
    const updated = await submitClientDecision(req.params.slug, {
      action,
      name,
      email,
      note,
    });
    if (!updated) return res.status(404).json({ error: 'Proposal not found' });
    res.json(updated);
  } catch (err) {
    console.error('POST /api/public/:slug/respond error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Static Assets & HTML Page Routes
// ---------------------------------------------------------------------------
app.use(express.static(PUBLIC_DIR));

app.get('/proposals/:id', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'editor.html'));
});

app.get('/p/:slug', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'client.html'));
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`SignOff running on http://localhost:${PORT}`);
  console.log(`MCP endpoint:    http://localhost:${PORT}/api/mcp`);
  console.log(
    `Database mode:   ${
      usingSupabase
        ? 'Supabase PostgreSQL (connected)'
        : 'Local JSON fallback (set SUPABASE_URL & SUPABASE_SECRET_KEY for Supabase)'
    }`
  );
  console.log('AI inside app:   NONE (0 AI APIs / 0 AI keys)');
});
