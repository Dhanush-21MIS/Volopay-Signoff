import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  createProposal,
  getProposalById,
  listProposals,
  updateProposal,
} from './db.js';

const LineItemSchema = z.object({
  label: z.string().min(1).describe('Short name of the deliverable or service'),
  description: z
    .string()
    .optional()
    .default('')
    .describe('Optional details about what is included'),
  qty: z.number().positive().default(1).describe('Quantity (hours, units, or milestones)'),
  unit_price: z.number().nonnegative().describe('Price per unit'),
});

function formatLinks(proposal, baseUrl) {
  const cleanBase = baseUrl.replace(/\/$/, '');
  return {
    edit_url: `${cleanBase}/proposals/${proposal.id}`,
    public_url: `${cleanBase}/p/${proposal.slug}`,
    dashboard_url: `${cleanBase}/`,
  };
}

export function buildMcpServer(baseUrl) {
  const server = new McpServer({
    name: 'signoff-proposals',
    version: '1.0.0',
  });

  server.tool(
    'create_proposal',
    'Create a new client proposal in SignOff from structured scope, timeline, and priced line items. Returns both an editor URL (for the owner to review/edit) and a live client approval URL.',
    {
      title: z.string().min(1).describe('Proposal title, e.g. "Website Redesign & SEO Launch"'),
      client_name: z.string().min(1).describe('Client or company name'),
      client_email: z.string().optional().default('').describe('Client email address'),
      company_name: z
        .string()
        .optional()
        .default('SignOff Studio')
        .describe('Sender agency or freelancer name'),
      summary: z.string().optional().default('').describe('Executive summary of the proposal'),
      timeline: z
        .string()
        .optional()
        .default('')
        .describe('Project phases or schedule, one phase per line'),
      notes: z
        .string()
        .optional()
        .default('50% deposit upon approval, 50% on delivery. Valid for 14 days.')
        .describe('Terms, payment schedule, or notes'),
      currency: z.string().optional().default('INR').describe('Currency (always INR / ₹)'),
      tax_rate: z.number().min(0).max(100).optional().default(0).describe('Optional tax percentage'),
      valid_until: z
        .string()
        .optional()
        .describe('Optional expiration date in YYYY-MM-DD format'),
      publish: z
        .boolean()
        .optional()
        .default(false)
        .describe('Set true to publish immediately; false keeps it as draft for human review'),
      line_items: z
        .array(LineItemSchema)
        .min(1)
        .describe('Priced deliverables included in the proposal'),
    },
    async (args) => {
      const proposal = await createProposal({
        title: args.title,
        client_name: args.client_name,
        client_email: args.client_email,
        company_name: args.company_name,
        summary: args.summary,
        timeline: args.timeline,
        notes: args.notes,
        currency: args.currency,
        tax_rate: args.tax_rate,
        valid_until: args.valid_until || null,
        status: args.publish ? 'published' : 'draft',
        line_items: args.line_items,
      });

      const links = formatLinks(proposal, baseUrl);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                message: `Proposal "${proposal.title}" created for ${proposal.client_name}.`,
                id: proposal.id,
                slug: proposal.slug,
                status: proposal.status,
                currency: proposal.currency,
                subtotal: proposal.subtotal,
                tax_amount: proposal.tax_amount,
                total: proposal.total,
                ...links,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.tool(
    'list_proposals',
    'List existing proposals in SignOff with their statuses, totals, view counts, and links.',
    {
      status: z
        .enum(['all', 'draft', 'published', 'approved', 'changes_requested'])
        .optional()
        .default('all')
        .describe('Optional status filter'),
    },
    async ({ status }) => {
      const rows = await listProposals({ status });
      const summary = rows.map((p) => ({
        id: p.id,
        title: p.title,
        client_name: p.client_name,
        status: p.status,
        currency: p.currency,
        total: p.total,
        view_count: p.view_count,
        approved_by: p.approved_by,
        client_note: p.client_note,
        ...formatLinks(p, baseUrl),
      }));

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ count: summary.length, proposals: summary }, null, 2),
          },
        ],
      };
    }
  );

  server.tool(
    'update_proposal',
    'Update an existing proposal’s text, pricing line items, tax rate, or status (draft/published).',
    {
      id: z.string().uuid().describe('The UUID of the proposal to update'),
      title: z.string().optional(),
      client_name: z.string().optional(),
      client_email: z.string().optional(),
      company_name: z.string().optional(),
      summary: z.string().optional(),
      timeline: z.string().optional(),
      notes: z.string().optional(),
      currency: z.string().optional(),
      tax_rate: z.number().min(0).max(100).optional(),
      valid_until: z.string().optional(),
      status: z.enum(['draft', 'published']).optional(),
      line_items: z.array(LineItemSchema).optional(),
    },
    async ({ id, ...patch }) => {
      const updated = await updateProposal(id, patch);
      if (!updated) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Proposal not found with id: ${id}` }],
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                message: `Proposal "${updated.title}" updated.`,
                id: updated.id,
                status: updated.status,
                total: updated.total,
                currency: updated.currency,
                ...formatLinks(updated, baseUrl),
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.tool(
    'get_proposal',
    'Fetch full details of a single proposal by its UUID, including all line items and client feedback.',
    {
      id: z.string().uuid().describe('Proposal UUID'),
    },
    async ({ id }) => {
      const proposal = await getProposalById(id);
      if (!proposal) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Proposal not found with id: ${id}` }],
        };
      }
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              { ...proposal, ...formatLinks(proposal, baseUrl) },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  return server;
}
