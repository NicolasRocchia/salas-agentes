import { refusal, RequestError } from './errors.ts';
import { quotaDetails } from './external-quotas.ts';

export type ToolResult = {
  content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};

export const success = (value: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

export function failure(error: unknown): ToolResult {
  if (!(error instanceof RequestError)) console.error(error);
  const text = error instanceof RequestError ? error.message : refusal(500, 'internal').message;
  const quota = quotaDetails(error);
  return { content: [{ type: 'text', text }], isError: true, ...(quota && { structuredContent: quota }) };
}

export async function answer(work: () => unknown): Promise<ToolResult> {
  try {
    return success(await work());
  } catch (error) {
    return failure(error);
  }
}

// Como imagen de MCP, no como texto: así el modelo la ve.
export function answerImage(work: () => { mime: string; data: Uint8Array }): ToolResult {
  try {
    const { mime, data } = work();
    return { content: [{ type: 'image', data: Buffer.from(data).toString('base64'), mimeType: mime }] };
  } catch (error) {
    return failure(error);
  }
}
