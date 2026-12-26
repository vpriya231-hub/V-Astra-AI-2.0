export const BYOK_STORAGE_KEY = "vastra_classic_gemini_key";
export const PRIMARY_MODEL = "gemini-3.5-flash-lite";
export const FALLBACK_MODEL = "gemini-3.1-flash-lite";

const SYSTEM_INSTRUCTION =
  "You are V-Astra AI, a professional, fast, and responsive chatbot. Your tone is helpful, polite, and technically savvy. You respond with clear, formatted markdown. You represent V-Astra AI, a high-performance AI entity. Keep responses concise but comprehensive.";

export class MissingApiKeyError extends Error {
  constructor() {
    super("Please add your free Gemini API key in Settings to start chatting.");
    this.name = "MissingApiKeyError";
  }
}

export const getStoredGeminiKey = (): string => {
  try {
    return localStorage.getItem(BYOK_STORAGE_KEY)?.trim() || "";
  } catch {
    return "";
  }
};

export const setStoredGeminiKey = (key: string): void => {
  const trimmed = key.trim();
  if (!trimmed) {
    clearStoredGeminiKey();
    return;
  }
  localStorage.setItem(BYOK_STORAGE_KEY, trimmed);
};

export const clearStoredGeminiKey = (): void => {
  localStorage.removeItem(BYOK_STORAGE_KEY);
};

interface GeminiRequestError extends Error {
  status?: number;
}

const callGeminiEndpoint = async (
  model: string,
  apiKey: string,
  contents: { role: "user" | "model"; parts: { text: string }[] }[],
  enableSearch: boolean
): Promise<string> => {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const payload: Record<string, unknown> = {
    contents,
    systemInstruction: {
      parts: [{ text: SYSTEM_INSTRUCTION }],
    },
  };

  if (enableSearch) {
    payload.tools = [{ googleSearch: {} }];
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    let message = `Gemini request failed (status ${response.status}).`;
    try {
      const errorData = await response.json();
      if (errorData?.error?.message) {
        message = errorData.error.message;
      }
    } catch {
      // Keep default status message when body is not JSON
    }
    const err: GeminiRequestError = new Error(message);
    err.status = response.status;
    throw err;
  }

  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const text = parts
      .map((part: { text?: string }) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
    if (text) return text;
  }

  throw new Error("Received an empty response from Gemini.");
};

const shouldFallbackToSecondary = (error: unknown): boolean => {
  const status = (error as GeminiRequestError)?.status;
  if (status === 404 || status === 429 || status === 500 || status === 503) {
    return true;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : "";
  return (
    msg.includes("quota") ||
    msg.includes("rate limit") ||
    msg.includes("not found") ||
    msg.includes("overloaded") ||
    msg.includes("unavailable")
  );
};

export const getGeminiResponse = async (
  prompt: string,
  history: { role: "user" | "model"; content: string }[] = [],
  enableSearch: boolean = false
): Promise<string> => {
  const apiKey = getStoredGeminiKey();
  if (!apiKey) {
    throw new MissingApiKeyError();
  }

  const contents = [
    ...history.map((h) => ({
      role: (h.role === "user" ? "user" : "model") as "user" | "model",
      parts: [{ text: h.content }],
    })),
    {
      role: "user" as const,
      parts: [{ text: prompt }],
    },
  ];

  try {
    return await callGeminiEndpoint(PRIMARY_MODEL, apiKey, contents, enableSearch);
  } catch (primaryError) {
    if (shouldFallbackToSecondary(primaryError)) {
      console.warn(
        `Primary model (${PRIMARY_MODEL}) unavailable, retrying with ${FALLBACK_MODEL}.`
      );
      return await callGeminiEndpoint(FALLBACK_MODEL, apiKey, contents, enableSearch);
    }
    throw primaryError;
  }
};
