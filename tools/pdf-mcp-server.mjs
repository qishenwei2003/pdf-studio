#!/usr/bin/env node
/**
 * PDF Studio MCP Server (stdio JSON-RPC 2.0)
 * Exposes native C++ pdf_cli.exe capabilities as MCP tools.
 */
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(__dirname, '../native/pdf-engine/build-release/Release/pdf_cli.exe');

const TOOLS = [
  {
    name: 'pdf_merge',
    description: 'Merge multiple PDF files into one output PDF',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' } },
        output: { type: 'string' },
      },
      required: ['paths', 'output'],
    },
  },
  {
    name: 'pdf_split',
    description: 'Split a page range [startPage, endPage] (1-based) from a PDF into a new file',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string' },
        startPage: { type: 'integer' },
        endPage: { type: 'integer' },
        output: { type: 'string' },
      },
      required: ['input', 'startPage', 'endPage', 'output'],
    },
  },
  {
    name: 'pdf_watermark',
    description: 'Add a diagonal text watermark to all pages of a PDF',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        text: { type: 'string' },
        opacity: { type: 'number', default: 0.25 },
        fontSize: { type: 'number', default: 36 },
        fontName: { type: 'string', default: 'simhei' },
        density: { type: 'integer', default: 1 },
        color: { type: 'string', default: '#b41e1e' },
      },
      required: ['path', 'text'],
    },
  },
  {
    name: 'pdf_sign',
    description: 'Add an electronic signature stamp on a PDF page',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        page: { type: 'integer' },
        x: { type: 'number' },
        y: { type: 'number' },
        signer: { type: 'string' },
      },
      required: ['path', 'page', 'x', 'y', 'signer'],
    },
  },
  {
    name: 'pdf_comment',
    description: 'Add a PDF text comment annotation (/Text) at (x, y)',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        page: { type: 'integer' },
        x: { type: 'number' },
        y: { type: 'number' },
        text: { type: 'string' },
      },
      required: ['path', 'page', 'x', 'y', 'text'],
    },
  },
  {
    name: 'pdf_get_forms',
    description: 'List AcroForm fields in a PDF',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'pdf_set_form',
    description: 'Set an AcroForm field value on a PDF page',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        page: { type: 'integer' },
        name: { type: 'string' },
        value: { type: 'string' },
      },
      required: ['path', 'page', 'name', 'value'],
    },
  },
  {
    name: 'pdf_extract_text',
    description: 'Extract native text objects with bounding boxes on a PDF page (1-based)',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        page: { type: 'integer' },
      },
      required: ['path', 'page'],
    },
  },
  {
    name: 'pdf_redact',
    description: 'Permanently redact (black out and strip underlying objects) a rectangular region on a PDF page (1-based)',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        page: { type: 'integer' },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
      },
      required: ['path', 'page', 'x', 'y', 'w', 'h'],
    },
  },
  {
    name: 'pdf_rotate',
    description: 'Rotate a PDF page (1-based) by delta degrees (e.g. 90, -90, 180)',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        page: { type: 'integer' },
        deltaDeg: { type: 'integer' },
      },
      required: ['path', 'page', 'deltaDeg'],
    },
  },
  {
    name: 'pdf_reorder',
    description: 'Reorder pages of a PDF according to comma-separated 1-based page numbers',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        orderCsv: { type: 'string' },
        output: { type: 'string' },
      },
      required: ['path', 'orderCsv', 'output'],
    },
  },
  {
    name: 'pdf_encrypt',
    description: 'Encrypt a PDF with AES-256 (R6) user and owner passwords',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        output: { type: 'string' },
        userPw: { type: 'string' },
        ownerPw: { type: 'string' },
      },
      required: ['path', 'output', 'userPw', 'ownerPw'],
    },
  },
];

function runCli(args) {
  return execFileSync(CLI, args, { encoding: 'utf-8' }).trim();
}

function handleCall(name, args) {
  switch (name) {
    case 'pdf_merge':
      runCli(['merge', args.paths.join('|'), args.output]);
      return { ok: true, output: args.output };
    case 'pdf_split':
      runCli(['split', args.input, String(args.startPage), String(args.endPage), args.output]);
      return { ok: true, output: args.output };
    case 'pdf_watermark':
      runCli([
        'watermark',
        args.path,
        args.text,
        String(args.opacity ?? 0.25),
        String(args.fontSize ?? 36),
        String(args.fontName ?? 'simhei'),
        String(args.density ?? 1),
        String(args.color ?? '#b41e1e'),
      ]);
      return { ok: true, path: args.path };
    case 'pdf_sign':
      runCli(['sign', args.path, String(args.page), String(args.x), String(args.y), args.signer]);
      return { ok: true, path: args.path };
    case 'pdf_comment':
      runCli(['comment', args.path, String(args.page), String(args.x), String(args.y), args.text]);
      return { ok: true, path: args.path };
    case 'pdf_get_forms':
      return JSON.parse(runCli(['forms', args.path]) || '[]');
    case 'pdf_set_form':
      runCli(['set_form', args.path, String(args.page), args.name, args.value]);
      return { ok: true, name: args.name, value: args.value };
    case 'pdf_extract_text':
      return JSON.parse(runCli(['extract_text', args.path, String(args.page)]) || '[]');
    case 'pdf_redact':
      runCli(['redact', args.path, String(args.page), String(args.x), String(args.y), String(args.w), String(args.h)]);
      return { ok: true, path: args.path };
    case 'pdf_rotate':
      runCli(['rotate', args.path, String(args.page), String(args.deltaDeg)]);
      return { ok: true, path: args.path };
    case 'pdf_reorder':
      runCli(['reorder', args.path, args.orderCsv, args.output]);
      return { ok: true, output: args.output };
    case 'pdf_encrypt':
      runCli(['encrypt', args.path, args.output, args.userPw, args.ownerPw]);
      return { ok: true, output: args.output };
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (id === undefined) return;
  try {
    let result;
    if (method === 'initialize') {
      result = {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'pdf-studio-mcp', version: '0.3.0' },
      };
    } else if (method === 'tools/list') {
      result = { tools: TOOLS };
    } else if (method === 'tools/call') {
      const data = handleCall(params.name, params.arguments || {});
      result = { content: [{ type: 'text', text: JSON.stringify(data) }] };
    } else {
      result = {};
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
  } catch (err) {
    process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: String(err) } }) + '\n'
    );
  }
});
