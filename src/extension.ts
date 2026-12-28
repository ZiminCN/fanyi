import * as vscode from "vscode";
const https = require("https");

// 全局开关
let isEnabled = true;

const CACHE_TTL = 10 * 60 * 1000;
const cache = new Map<string, { at: number; out: string }>();
const inflight = new Map<string, Promise<string>>();

export function activate(context: vscode.ExtensionContext) {
  console.log("Congratulations,扩展 fanyi 已经激活!");

  context.subscriptions.push(
    vscode.languages.registerHoverProvider("*", {
      provideHover: handleSelectTextHover,
    }),
    vscode.commands.registerCommand("fanyi-disable", () => {
      isEnabled = false;
      vscode.window.showInformationMessage("关闭了翻译功能");
    }),
    vscode.commands.registerCommand("fanyi-enable", () => {
      isEnabled = true;
      vscode.window.showInformationMessage("开启了翻译功能");
    }),
    vscode.commands.registerTextEditorCommand("editorCommand", (textEditor) => {
      console.log(textEditor);
    })
  );
}

async function handleSelectTextHover(document: vscode.TextDocument, position: vscode.Position) {
  if (!isEnabled) return;
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document !== document) return;

  const selection = editor.selection;
  let text = "";
  if (!selection.isEmpty && selection.contains(position)) {
    text = document.getText(selection);
  } else if (selection.isEmpty) {
    const range = document.getWordRangeAtPosition(position);
    if (range) text = document.getText(range);
  }
  text = text.trim();
  if (!text) return;

  const md = new vscode.MarkdownString();
  try {
    const [out, dict] = await Promise.all([translate(text), lookupDict(text)]);
    if (dict) md.appendMarkdown(`**释义:**  \n${escapeMd(dict)}\n\n`);
    md.appendMarkdown(`**翻译:**  \n${escapeMd(out)}`);
  } catch (e: any) {
    md.appendMarkdown(`**翻译失败:** ${escapeMd(String(e?.message ?? e))}`);
  }
  return new vscode.Hover(md);
}

function translate(text: string): Promise<string> {
  const hit = cache.get(text);
  if (hit && Date.now() - hit.at < CACHE_TTL) return Promise.resolve(hit.out);
  const pending = inflight.get(text);
  if (pending) return pending;

  const to = /[一-鿿]/.test(text) ? "en" : "zh-CN";
  const url =
    "https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto" +
    `&tl=${to}&format=text&q=${encodeURIComponent(text)}`;

  const p = fetchJson(url)
    .then((data) => {
      const out = Array.isArray(data?.[0]) ? String(data[0][0] ?? "") : "";
      if (!out) throw new Error("接口返回为空");
      cache.set(text, { at: Date.now(), out });
      return out;
    })
    .finally(() => inflight.delete(text));
  inflight.set(text, p);
  return p;
}

async function lookupDict(text: string): Promise<string> {
  if (/\s/.test(text) || text.length > 32) return "";
  try {
    const d = await fetchJson(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(text)}`, 3000);
    const w = d?.ec?.word?.[0];
    if (!w) return "";
    const lines: string[] = [];
    if (w.usphone || w.ukphone) lines.push(`美 [${w.usphone ?? ""}] 英 [${w.ukphone ?? ""}]`);
    for (const t of w.trs ?? []) {
      const i = t?.tr?.[0]?.l?.i?.[0];
      if (i) lines.push(String(i));
    }
    return lines.join("  \n");
  } catch {
    return "";
  }
}

function fetchJson(url: string, timeoutMs = 5000): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: timeoutMs }, (res: any) => {
      let body = "";
      res.setEncoding("utf-8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error("返回内容不是 JSON"));
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("请求超时")));
    req.on("error", reject);
  });
}

function escapeMd(s: string) {
  return s.replace(/([\\`*_{}\[\]()#+\-.!<>|~])/g, "\\$1");
}

export function deactivate() {}
