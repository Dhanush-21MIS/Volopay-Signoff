import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const RAW_SUPABASE_URL = process.env.SUPABASE_URL?.trim();
const SUPABASE_URL = RAW_SUPABASE_URL
  ? (() => {
      try {
        return new URL(RAW_SUPABASE_URL).origin;
      } catch {
        return RAW_SUPABASE_URL;
      }
    })()
  : '';
const SUPABASE_KEY = (
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY
)?.trim();

export const usingSupabase = Boolean(SUPABASE_URL && SUPABASE_KEY);

const supabase = usingSupabase
  ? createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'proposals.json');

export function slugify(text) {
  const base = String(text || 'proposal')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'proposal'}-${suffix}`;
}

export function computeTotals(proposal, lineItems = []) {
  const items = [...lineItems]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((item) => {
      const qty = Number(item.qty) || 0;
      const unit_price = Number(item.unit_price) || 0;
      const line_total = Math.round(qty * unit_price * 100) / 100;
      return {
        ...item,
        qty,
        unit_price,
        line_total,
      };
    });

  const subtotal =
    Math.round(items.reduce((sum, i) => sum + i.line_total, 0) * 100) / 100;
  const tax_rate = Number(proposal?.tax_rate) || 0;
  const tax_amount = Math.round(subtotal * (tax_rate / 100) * 100) / 100;
  const total = Math.round((subtotal + tax_amount) * 100) / 100;

  return { line_items: items, subtotal, tax_rate, tax_amount, total };
}

function enrichProposal(proposal, lineItems = []) {
  if (!proposal) return null;
  const totals = computeTotals(proposal, lineItems);
  return {
    ...proposal,
    view_count: Number(proposal.view_count) || 0,
    ...totals,
  };
}

// ---------------------------------------------------------------------------
// Local JSON fallback store (used only when Supabase env vars are not set)
// ---------------------------------------------------------------------------
function ensureLocalStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    const now = new Date().toISOString();
    const demoId = crypto.randomUUID();
    const seed = {
      proposals: [
        {
          id: demoId,
          slug: 'acme-brand-refresh-demo',
          title: 'Brand Refresh & Website Redesign',
          client_name: 'Acme Logistics',
          client_email: 'maya@acmelogistics.io',
          company_name: 'SignOff Studio',
          summary:
            'A focused 4-week redesign to modernize Acme Logistics’ positioning, refresh visual identity assets, and ship a conversion-ready product marketing site.',
          timeline: 'Week 1: Discovery & Messaging\nWeek 2: Visual Identity & Wireframes\nWeek 3: High-Fidelity Design & Build\nWeek 4: QA, Launch & Handoff',
          notes: '50% deposit upon approval, 50% on final delivery. Includes 2 rounds of revisions per milestone.',
          currency: 'USD',
          tax_rate: 0,
          valid_until: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
          status: 'published',
          view_count: 3,
          approved_by: null,
          approved_email: null,
          approved_at: null,
          client_note: null,
          created_at: now,
          updated_at: now,
        },
      ],
      line_items: [
        {
          id: crypto.randomUUID(),
          proposal_id: demoId,
          label: 'Discovery & Messaging Sprint',
          description: 'Stakeholder interviews, positioning brief, and page structure.',
          qty: 1,
          unit_price: 1500,
          sort_order: 0,
          created_at: now,
        },
        {
          id: crypto.randomUUID(),
          proposal_id: demoId,
          label: 'Visual Identity Refresh',
          description: 'Updated color palette, typography system, and core UI components.',
          qty: 1,
          unit_price: 2200,
          sort_order: 1,
          created_at: now,
        },
        {
          id: crypto.randomUUID(),
          proposal_id: demoId,
          label: 'Responsive Marketing Site',
          description: '5 core pages built, QA-tested, and deployed with analytics.',
          qty: 1,
          unit_price: 2800,
          sort_order: 2,
          created_at: now,
        },
      ],
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(seed, null, 2), 'utf8');
  }
}

function readLocalStore() {
  ensureLocalStore();
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function writeLocalStore(store) {
  ensureLocalStore();
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
}

function normalizeLineItemsInput(items = [], proposalId) {
  const now = new Date().toISOString();
  return (Array.isArray(items) ? items : []).map((item, idx) => ({
    id: crypto.randomUUID(),
    proposal_id: proposalId,
    label: String(item.label || item.name || `Item ${idx + 1}`).trim(),
    description: String(item.description || '').trim(),
    qty: Number.isFinite(Number(item.qty)) ? Number(item.qty) : 1,
    unit_price: Number.isFinite(Number(item.unit_price)) ? Number(item.unit_price) : 0,
    sort_order: idx,
    created_at: now,
  }));
}

// ---------------------------------------------------------------------------
// Data Access Layer
// ---------------------------------------------------------------------------
export async function listProposals({ status } = {}) {
  if (usingSupabase) {
    let query = supabase
      .from('proposals')
      .select('*, line_items(*)')
      .order('created_at', { ascending: false });

    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data || []).map((row) => {
      const { line_items = [], ...proposal } = row;
      return enrichProposal(proposal, line_items);
    });
  }

  const store = readLocalStore();
  let rows = [...store.proposals].sort(
    (a, b) => new Date(b.created_at) - new Date(a.created_at)
  );
  if (status && status !== 'all') {
    rows = rows.filter((p) => p.status === status);
  }
  return rows.map((p) =>
    enrichProposal(
      p,
      store.line_items.filter((li) => li.proposal_id === p.id)
    )
  );
}

export async function getProposalById(id) {
  if (usingSupabase) {
    const { data, error } = await supabase
      .from('proposals')
      .select('*, line_items(*)')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;
    const { line_items = [], ...proposal } = data;
    return enrichProposal(proposal, line_items);
  }

  const store = readLocalStore();
  const proposal = store.proposals.find((p) => p.id === id);
  if (!proposal) return null;
  return enrichProposal(
    proposal,
    store.line_items.filter((li) => li.proposal_id === proposal.id)
  );
}

export async function getProposalBySlug(slug, { incrementView = false } = {}) {
  if (usingSupabase) {
    const { data, error } = await supabase
      .from('proposals')
      .select('*, line_items(*)')
      .eq('slug', slug)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;

    if (incrementView) {
      const nextCount = (Number(data.view_count) || 0) + 1;
      await supabase
        .from('proposals')
        .update({ view_count: nextCount })
        .eq('id', data.id);
      data.view_count = nextCount;
    }

    const { line_items = [], ...proposal } = data;
    return enrichProposal(proposal, line_items);
  }

  const store = readLocalStore();
  const proposal = store.proposals.find((p) => p.slug === slug);
  if (!proposal) return null;

  if (incrementView) {
    proposal.view_count = (Number(proposal.view_count) || 0) + 1;
    writeLocalStore(store);
  }

  return enrichProposal(
    proposal,
    store.line_items.filter((li) => li.proposal_id === proposal.id)
  );
}

export async function createProposal(input = {}) {
  const now = new Date().toISOString();
  const slug = input.slug ? slugify(input.slug) : slugify(`${input.client_name || ''}-${input.title || 'proposal'}`);
  const allowedStatuses = new Set(['draft', 'published', 'approved', 'changes_requested']);
  const status = allowedStatuses.has(input.status) ? input.status : 'draft';

  const payload = {
    title: String(input.title || 'Untitled Proposal').trim(),
    client_name: String(input.client_name || 'Client').trim(),
    client_email: String(input.client_email || '').trim(),
    company_name: String(input.company_name || 'SignOff Studio').trim(),
    summary: String(input.summary || '').trim(),
    timeline: String(input.timeline || '').trim(),
    notes: String(input.notes || '').trim(),
    currency: 'INR',
    tax_rate: Number.isFinite(Number(input.tax_rate)) ? Number(input.tax_rate) : 0,
    valid_until: input.valid_until || null,
    status,
    slug,
  };

  if (usingSupabase) {
    const { data: created, error } = await supabase
      .from('proposals')
      .insert(payload)
      .select('*')
      .single();

    if (error) throw new Error(error.message);

    const normalizedItems = normalizeLineItemsInput(input.line_items, created.id).map(
      ({ id: _omit, created_at: _omit2, ...rest }) => rest
    );

    let insertedItems = [];
    if (normalizedItems.length > 0) {
      const { data: items, error: itemError } = await supabase
        .from('line_items')
        .insert(normalizedItems)
        .select('*');
      if (itemError) throw new Error(itemError.message);
      insertedItems = items || [];
    }

    return enrichProposal(created, insertedItems);
  }

  const store = readLocalStore();
  const id = crypto.randomUUID();
  const proposal = {
    id,
    ...payload,
    view_count: 0,
    approved_by: null,
    approved_email: null,
    approved_at: null,
    client_note: null,
    created_at: now,
    updated_at: now,
  };
  const items = normalizeLineItemsInput(input.line_items, id);
  store.proposals.push(proposal);
  store.line_items.push(...items);
  writeLocalStore(store);

  return enrichProposal(proposal, items);
}

export async function updateProposal(id, patch = {}) {
  const existing = await getProposalById(id);
  if (!existing) return null;

  const allowedStatuses = new Set(['draft', 'published', 'approved', 'changes_requested']);
  const updates = {};

  const fieldMap = [
    'title',
    'client_name',
    'client_email',
    'company_name',
    'summary',
    'timeline',
    'notes',
  ];
  for (const field of fieldMap) {
    if (patch[field] !== undefined) {
      updates[field] = String(patch[field]).trim();
    }
  }
  if (patch.currency !== undefined) {
    updates.currency = 'INR';
  }
  if (patch.tax_rate !== undefined) {
    updates.tax_rate = Number.isFinite(Number(patch.tax_rate))
      ? Math.max(0, Math.min(100, Number(patch.tax_rate)))
      : 0;
  }
  if (patch.valid_until !== undefined) {
    updates.valid_until = patch.valid_until || null;
  }
  if (patch.status !== undefined && allowedStatuses.has(patch.status)) {
    updates.status = patch.status;
  }

  if (usingSupabase) {
    let updatedRow = existing;
    if (Object.keys(updates).length > 0) {
      const { data, error } = await supabase
        .from('proposals')
        .update(updates)
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      updatedRow = data;
    }

    if (Array.isArray(patch.line_items)) {
      const { error: delError } = await supabase
        .from('line_items')
        .delete()
        .eq('proposal_id', id);
      if (delError) throw new Error(delError.message);

      const normalizedItems = normalizeLineItemsInput(patch.line_items, id).map(
        ({ id: _omit, created_at: _omit2, ...rest }) => rest
      );

      let newItems = [];
      if (normalizedItems.length > 0) {
        const { data: inserted, error: insError } = await supabase
          .from('line_items')
          .insert(normalizedItems)
          .select('*');
        if (insError) throw new Error(insError.message);
        newItems = inserted || [];
      }
      return enrichProposal(updatedRow, newItems);
    }

    return getProposalById(id);
  }

  const store = readLocalStore();
  const idx = store.proposals.findIndex((p) => p.id === id);
  if (idx === -1) return null;

  store.proposals[idx] = {
    ...store.proposals[idx],
    ...updates,
    updated_at: new Date().toISOString(),
  };

  if (Array.isArray(patch.line_items)) {
    store.line_items = store.line_items.filter((li) => li.proposal_id !== id);
    const items = normalizeLineItemsInput(patch.line_items, id);
    store.line_items.push(...items);
  }

  writeLocalStore(store);
  return enrichProposal(
    store.proposals[idx],
    store.line_items.filter((li) => li.proposal_id === id)
  );
}

export async function deleteProposal(id) {
  if (usingSupabase) {
    const { error } = await supabase.from('proposals').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return true;
  }

  const store = readLocalStore();
  const prevLen = store.proposals.length;
  store.proposals = store.proposals.filter((p) => p.id !== id);
  store.line_items = store.line_items.filter((li) => li.proposal_id !== id);
  writeLocalStore(store);
  return store.proposals.length < prevLen;
}

export async function submitClientDecision(slug, { action, name, email, note } = {}) {
  const existing = await getProposalBySlug(slug);
  if (!existing) return null;

  const now = new Date().toISOString();
  const isApprove = action === 'approve';
  const updates = isApprove
    ? {
        status: 'approved',
        approved_by: String(name || existing.client_name || 'Client').trim(),
        approved_email: String(email || existing.client_email || '').trim(),
        approved_at: now,
        client_note: String(note || '').trim(),
      }
    : {
        status: 'changes_requested',
        approved_by: String(name || existing.client_name || 'Client').trim(),
        approved_email: String(email || existing.client_email || '').trim(),
        client_note: String(note || '').trim(),
      };

  if (usingSupabase) {
    const { error } = await supabase
      .from('proposals')
      .update(updates)
      .eq('id', existing.id);
    if (error) throw new Error(error.message);
    return getProposalById(existing.id);
  }

  const store = readLocalStore();
  const idx = store.proposals.findIndex((p) => p.id === existing.id);
  if (idx === -1) return null;
  store.proposals[idx] = {
    ...store.proposals[idx],
    ...updates,
    updated_at: now,
  };
  writeLocalStore(store);
  return enrichProposal(
    store.proposals[idx],
    store.line_items.filter((li) => li.proposal_id === existing.id)
  );
}
