/**
 * 从模型回复中提取 JSON 对象
 *
 * 模型常见三种「脏输出」：包在 ```json 代码块里、前后带解释性文字、被截断。
 * 这里做最小必要的容错而非宽松解析——解析失败要如实报错，由调用方回灌重试，
 * 绝不做「猜一个大概」的修补（那会把错误的 schema 写进库）。
 */

export type ExtractResult =
	| { ok: true; value: unknown }
	| { ok: false; error: string };

/** 去掉代码块围栏，只保留内部内容 */
function stripCodeFence(text: string): string {
	const fenced = /^\s*```(?:json|JSON)?\s*([\s\S]*?)\s*```\s*$/m.exec(text);
	return fenced ? fenced[1] : text;
}

/**
 * 从文本中截取第一个完整 JSON 对象
 * 扫描时跟踪字符串与转义，避免把字符串里的花括号当成结构边界
 */
function sliceFirstObject(text: string): string | null {
	const start = text.indexOf("{");
	if (start < 0) return null;

	let depth = 0;
	let inString = false;
	let escaped = false;

	for (let index = start; index < text.length; index++) {
		const char = text[index];

		if (inString) {
			if (escaped) escaped = false;
			else if (char === "\\") escaped = true;
			else if (char === '"') inString = false;
			continue;
		}

		if (char === '"') {
			inString = true;
			continue;
		}
		if (char === "{") depth += 1;
		else if (char === "}") {
			depth -= 1;
			if (depth === 0) return text.slice(start, index + 1);
		}
	}
	// 走到结尾仍未闭合：说明输出被截断
	return null;
}

/** 提取 JSON 对象；失败时给出可回灌给模型的简短原因 */
export function extractJsonObject(text: string): ExtractResult {
	const raw = text.trim();
	if (!raw) return { ok: false, error: "模型返回为空" };

	const body = stripCodeFence(raw).trim();
	const sliced = sliceFirstObject(body);
	if (!sliced) {
		return { ok: false, error: "返回内容中没有完整的 JSON 对象（可能被截断）" };
	}

	try {
		return { ok: true, value: JSON.parse(sliced) };
	} catch (error) {
		return {
			ok: false,
			error: `JSON 解析失败：${error instanceof Error ? error.message : "格式错误"}`,
		};
	}
}
