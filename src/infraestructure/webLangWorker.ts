import { validateWebDocument, type WebLangDiagnostic } from "../domain/webLangValidator";

export interface WebLangValidateRequest {
  id: number;
  filePath: string;
  content: string;
}

export interface WebLangValidateResponse {
  id: number;
  diagnostics: WebLangDiagnostic[];
}

self.addEventListener("message", (event: MessageEvent<WebLangValidateRequest>) => {
  const { id, filePath, content } = event.data;
  const diagnostics = validateWebDocument(filePath, content);
  const response: WebLangValidateResponse = { id, diagnostics };
  self.postMessage(response);
});
