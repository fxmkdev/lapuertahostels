import {
  isGlobalPreviewPath,
  isPreviewDocument,
} from "@lapuertahostels/live-preview";
import {
  createPreviewBridgeClient,
  PreviewConnectionError,
} from "./preview-bridge";
import type { useLivePreview } from "@payloadcms/live-preview-react";

type RequestHandler = NonNullable<
  Parameters<typeof useLivePreview>[0]["requestHandler"]
>;

export type PreviewSnapshot<T> = {
  data: T;
  hasLoaded?: boolean;
  error: "authentication" | "request" | "connection" | null;
};

export function createPreviewRequestHandler<T>({
  initialData,
  documentPath,
  locale,
  onChange,
}: {
  initialData: T;
  documentPath: string;
  locale: string;
  onChange: (snapshot: PreviewSnapshot<T>) => void;
}) {
  const bridge = createPreviewBridgeClient(documentPath, locale);
  let lastValidData = initialData;
  let hasLoaded = false;
  let latestRequest = 0;
  const expectedId = isGlobalPreviewPath(documentPath)
    ? undefined
    : (initialData as { id?: unknown }).id;

  const refresh = async (serverURL: string, depth: number) => {
    const request = ++latestRequest;
    let error: PreviewSnapshot<T>["error"] = "request";

    try {
      const response = await bridge.request(serverURL, depth);

      if (response.status === 401 || response.status === 403) {
        error = "authentication";
      }
      if (!response.ok) throw new Error("Preview request failed");

      const document: unknown = await response.json();
      if (!isPreviewDocument(document, expectedId)) {
        throw new Error("Invalid preview document");
      }

      if (request === latestRequest) {
        lastValidData = document as T;
        hasLoaded = true;
        onChange({ data: lastValidData, error: null, hasLoaded });
      }
    } catch (cause) {
      if (cause instanceof PreviewConnectionError) error = "connection";
      if (request === latestRequest) {
        onChange({ data: lastValidData, error, hasLoaded });
      }
    }

    // Always resolve with a document, including on network and parsing errors.
    // Otherwise the SDK either caches the error body or rejects without handling it.
    return Response.json(lastValidData);
  };
  const requestHandler: RequestHandler = (args) =>
    refresh(args.serverURL, args.data.depth ?? 0);

  return {
    requestHandler,
    refresh,
    cancelPending: () => {
      latestRequest++;
      bridge.cancelPending();
    },
  };
}
