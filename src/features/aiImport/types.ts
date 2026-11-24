export interface ParsedShiftItem {
  date: string; // YYYY-MM-DD
  shiftType: string;
  hours: number;
  rawLabel: string;
}

export interface ParsedScheduleResponse {
  detectedNames: string[];
  month: number;
  year: number;
  schedulesByPerson: Record<string, ParsedShiftItem[]>;
}

export interface AiImportPayload {
  kind: 'file' | 'excel_text';
  mimeType?: string;
  fileName: string;
  base64Data?: string;
  excelText?: string;
  hintMonth: number;
  hintYear: number;
}

export type AiImportErrorCode =
  | 'NOT_CONFIGURED'
  | 'NOT_SIGNED_IN'
  | 'AI_QUOTA_EXCEEDED'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_FILE'
  | 'PARSE_FAILED';

export class AiImportError extends Error {
  code: AiImportErrorCode;
  constructor(code: AiImportErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
