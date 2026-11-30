// converter/local_server.ts — macOS Keynote / Windows・Linux LibreOffice 対応ローカル & コンテナ PDF 変換サーバー

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

export type ConverterEngine = "keynote" | "soffice";

export interface ConvertResult {
  pdfBytes: Uint8Array;
  engine: ConverterEngine;
}

export type ConvertFunction = (
  keyBytes: Uint8Array,
  filename: string,
) => Promise<ConvertResult>;

/**
 * OS とインストール済みアプリから使用する変換エンジンを判定する
 */
export async function detectAvailableEngine(
  preferred: string = Deno.env.get("CONVERTER_ENGINE") || "auto",
): Promise<ConverterEngine> {
  const mode = preferred.trim().toLowerCase();
  if (mode === "keynote" || mode === "soffice") {
    return mode;
  }

  if (Deno.build.os === "darwin") {
    try {
      const stat = await Deno.stat("/Applications/Keynote.app");
      if (stat.isDirectory) {
        return "keynote";
      }
    } catch {
      // Keynote が無ければ soffice へフォールバック
    }
  }
  return "soffice";
}

/**
 * LibreOffice (soffice) 実行パスを解決する
 */
export async function resolveSofficeCommand(): Promise<string> {
  const envPath = Deno.env.get("SOFFICE_PATH")?.trim();
  if (envPath) return envPath;

  const candidates = Deno.build.os === "windows"
    ? [
      "soffice.exe",
      "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
      "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
    ]
    : Deno.build.os === "darwin"
    ? [
      "soffice",
      "/opt/homebrew/bin/soffice",
      "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    ]
    : ["soffice", "/usr/bin/soffice"];

  for (const candidate of candidates) {
    if (!candidate.includes("/") && !candidate.includes("\\")) {
      return candidate;
    }
    try {
      await Deno.stat(candidate);
      return candidate;
    } catch {
      // 次の候補へ
    }
  }
  return "soffice";
}

/**
 * macOS Keynote.app (AppleScript) で .key を .pdf にエクスポートする
 */
async function convertWithKeynote(
  inputPath: string,
  outputPath: string,
): Promise<Uint8Array> {
  const script = [
    "on run argv",
    "set inFile to POSIX file (item 1 of argv)",
    "set outFile to POSIX file (item 2 of argv)",
    'tell application "Keynote"',
    "set doc to open inFile",
    "export doc to outFile as PDF",
    "close doc saving no",
    "end tell",
    "end run",
  ].join("\n");

  const cmd = new Deno.Command("osascript", {
    args: ["-e", script, inputPath, outputPath],
    stdout: "piped",
    stderr: "piped",
  });
  const out = await cmd.output();
  if (!out.success) {
    const errText = new TextDecoder().decode(out.stderr).trim();
    throw new Error(`Keynote export failed: ${errText || `exit ${out.code}`}`);
  }
  return await Deno.readFile(outputPath);
}

/**
 * LibreOffice (soffice --headless) で .key を .pdf に変換する
 */
async function convertWithSoffice(
  inputPath: string,
  outDir: string,
): Promise<Uint8Array> {
  const soffice = await resolveSofficeCommand();
  const profileDir = `${outDir}/lo-profile`;
  await Deno.mkdir(profileDir, { recursive: true });
  const profileUri = Deno.build.os === "windows"
    ? `file:///${profileDir.replace(/\\/g, "/")}`
    : `file://${profileDir}`;

  const cmd = new Deno.Command(soffice, {
    args: [
      `-env:UserInstallation=${profileUri}`,
      "--headless",
      "--norestore",
      "--convert-to",
      "pdf",
      "--outdir",
      outDir,
      inputPath,
    ],
    stdout: "piped",
    stderr: "piped",
  });
  const out = await cmd.output();
  if (!out.success) {
    const errText = new TextDecoder().decode(out.stderr).trim();
    throw new Error(`LibreOffice convert failed: ${errText || `exit ${out.code}`}`);
  }

  const pdfPath = inputPath.replace(/\.key$/i, ".pdf");
  return await Deno.readFile(pdfPath);
}

/**
 * .key バイト列を PDF バイト列へ変換する
 */
export async function convertKeyBytes(
  keyBytes: Uint8Array,
  filename: string,
): Promise<ConvertResult> {
  const tempDir = await Deno.makeTempDir({ prefix: "manaba-key-" });
  const safeBase = filename.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.key$/i, "") ||
    "presentation";
  const inputPath = `${tempDir}/${safeBase}.key`;
  const outputPath = `${tempDir}/${safeBase}.pdf`;

  try {
    await Deno.writeFile(inputPath, keyBytes);
    const engine = await detectAvailableEngine();
    if (engine === "keynote") {
      const pdfBytes = await convertWithKeynote(inputPath, outputPath);
      return { pdfBytes, engine };
    }
    const pdfBytes = await convertWithSoffice(inputPath, tempDir);
    return { pdfBytes, engine };
  } finally {
    await Deno.remove(tempDir, { recursive: true }).catch(() => {});
  }
}

/**
 * HTTP リクエストハンドラを生成する（テスト時に変換関数を差し替え可能）
 */
export function createRequestHandler(
  convertFn: ConvertFunction = convertKeyBytes,
  engineResolver: () => Promise<string> = detectAvailableEngine,
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (req.method === "GET" && url.pathname === "/health") {
      const engine = await engineResolver();
      return Response.json(
        { ok: true, engine },
        { status: 200, headers: CORS_HEADERS },
      );
    }

    if (req.method === "POST" && url.pathname === "/convert") {
      try {
        const { keyBytes, filename } = await extractKeyPayload(req);
        if (keyBytes.length === 0) {
          return Response.json(
            { ok: false, error: "empty_file" },
            { status: 400, headers: CORS_HEADERS },
          );
        }

        const result = await convertFn(keyBytes, filename);
        const pdfName = filename.replace(/\.key$/i, "") + ".pdf";
        return new Response(new Uint8Array(result.pdfBytes), {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            "content-type": "application/pdf",
            "content-disposition": `inline; filename="${encodeURIComponent(pdfName)}"`,
            "x-converter-engine": result.engine,
          },
        });
      } catch (err) {
        return Response.json(
          {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
          { status: 500, headers: CORS_HEADERS },
        );
      }
    }

    return Response.json(
      { ok: false, error: "not_found" },
      { status: 404, headers: CORS_HEADERS },
    );
  };
}

async function extractKeyPayload(
  req: Request,
): Promise<{ keyBytes: Uint8Array; filename: string }> {
  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new Error("multipart field 'file' is required");
    }
    return {
      keyBytes: new Uint8Array(await file.arrayBuffer()),
      filename: file.name || "presentation.key",
    };
  }
  return {
    keyBytes: new Uint8Array(await req.arrayBuffer()),
    filename: "presentation.key",
  };
}

if (import.meta.main) {
  const port = Number(Deno.env.get("PORT") || "8787");
  const hostname = Deno.env.get("HOST") || "127.0.0.1";
  const engine = await detectAvailableEngine();
  console.log(
    `[manaba-ext converter] Listening on http://${hostname}:${port}/convert (engine=${engine})`,
  );
  Deno.serve({ port, hostname }, createRequestHandler());
}
