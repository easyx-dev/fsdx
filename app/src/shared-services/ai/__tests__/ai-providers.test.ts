/**
 * AI 厂商配置服务测试：fetchProviderModels 拉取 OpenAI 兼容 /models 端点
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFetch, mockRecordExternalCall, mockGetConfig, mockUpsertConfig } =
	vi.hoisted(() => ({
		mockFetch: vi.fn(),
		mockRecordExternalCall: vi.fn(),
		mockGetConfig: vi.fn(),
		mockUpsertConfig: vi.fn(),
	}));

vi.mock("#/shared-services/config/config.server", () => ({
	getConfig: mockGetConfig,
	upsertConfig: mockUpsertConfig,
}));
vi.mock("#/shared-services/logger", () => ({
	logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("#/shared-services/external-observability", () => ({
	recordExternalCall: mockRecordExternalCall,
}));

import { logger } from "#/shared-services/logger";
import {
	fetchProviderModels,
	getAiProviderList,
	saveAiProviderList,
} from "../ai-providers.server";

/** 构造一个 OK 的 fetch 响应 */
function okResponse(data: unknown): Response {
	return {
		ok: true,
		status: 200,
		json: vi.fn().mockResolvedValue(data),
	} as unknown as Response;
}

/** 构造一个非 OK 的 fetch 响应 */
function errResponse(status: number): Response {
	return { ok: false, status } as unknown as Response;
}

beforeEach(() => {
	mockFetch.mockReset();
	mockRecordExternalCall.mockClear();
	vi.stubGlobal("fetch", mockFetch);
});

describe("fetchProviderModels", () => {
	it("拼接收尾去斜杠的 baseUrl 并带 Bearer 头，返回模型 id 列表", async () => {
		mockFetch.mockResolvedValue(
			okResponse({
				data: [{ id: "deepseek-chat" }, { id: "deepseek-reasoner" }],
			}),
		);
		const ids = await fetchProviderModels(
			"https://api.deepseek.com/v1/",
			"sk-test",
		);
		expect(ids).toEqual(["deepseek-chat", "deepseek-reasoner"]);
		expect(mockFetch).toHaveBeenCalledWith(
			"https://api.deepseek.com/v1/models",
			expect.objectContaining({
				headers: { Authorization: "Bearer sk-test" },
			}),
		);
	});

	it("HTTP 非 200 时抛含状态码的友好错误", async () => {
		mockFetch.mockResolvedValue(errResponse(401));
		await expect(
			fetchProviderModels("https://api.deepseek.com/v1", "sk"),
		).rejects.toThrow("HTTP 401");
	});

	it("响应 data 非数组时抛格式异常", async () => {
		mockFetch.mockResolvedValue(okResponse({ data: "oops" }));
		await expect(
			fetchProviderModels("https://api.deepseek.com/v1", "sk"),
		).rejects.toThrow("响应格式异常");
	});

	it("data 为空数组时抛未获取到模型", async () => {
		mockFetch.mockResolvedValue(okResponse({ data: [] }));
		await expect(
			fetchProviderModels("https://api.deepseek.com/v1", "sk"),
		).rejects.toThrow("未获取到可用模型");
	});

	it("网络异常时抛连接失败", async () => {
		mockFetch.mockRejectedValue(new Error("network"));
		await expect(
			fetchProviderModels("https://api.deepseek.com/v1", "sk"),
		).rejects.toThrow("连接 AI 服务失败");
	});

	it("成功与失败都经 recordExternalCall 记外部调用", async () => {
		mockFetch.mockResolvedValue(okResponse({ data: [{ id: "m1" }] }));
		await fetchProviderModels("https://api.deepseek.com/v1", "sk");
		expect(mockRecordExternalCall).toHaveBeenLastCalledWith(
			expect.objectContaining({
				system: "ai",
				operation: "ai.models",
				success: true,
				status: 200,
			}),
		);

		mockFetch.mockResolvedValue(errResponse(401));
		await expect(
			fetchProviderModels("https://api.deepseek.com/v1", "sk"),
		).rejects.toThrow("HTTP 401");
		expect(mockRecordExternalCall).toHaveBeenLastCalledWith(
			expect.objectContaining({
				system: "ai",
				operation: "ai.models",
				success: false,
				status: 401,
			}),
		);
	});

	it("HTTP 成功但响应体不可用时同样计为失败（指标按调用是否真正可用统计）", async () => {
		mockFetch.mockResolvedValue(okResponse({ data: "oops" }));
		await expect(
			fetchProviderModels("https://api.deepseek.com/v1", "sk"),
		).rejects.toThrow("响应格式异常");
		expect(mockRecordExternalCall).toHaveBeenLastCalledWith(
			expect.objectContaining({
				system: "ai",
				success: false,
				status: 200,
				error: "模型列表响应格式异常",
			}),
		);
	});

	it("响应体为空数组时计为失败", async () => {
		mockFetch.mockResolvedValue(okResponse({ data: [] }));
		await expect(
			fetchProviderModels("https://api.deepseek.com/v1", "sk"),
		).rejects.toThrow("未获取到可用模型");
		expect(mockRecordExternalCall).toHaveBeenLastCalledWith(
			expect.objectContaining({ success: false, error: "未获取到可用模型" }),
		);
	});

	it("响应体非法 JSON 时归一化为可读文案而非原始 SyntaxError", async () => {
		mockFetch.mockResolvedValue({
			ok: true,
			status: 200,
			json: vi.fn().mockRejectedValue(new SyntaxError("Unexpected token <")),
		} as unknown as Response);

		await expect(
			fetchProviderModels("https://api.deepseek.com/v1", "sk"),
		).rejects.toThrow("模型列表响应格式异常");
		expect(mockRecordExternalCall).toHaveBeenLastCalledWith(
			expect.objectContaining({ success: false, status: 200 }),
		);
	});

	it("data 含非法元素时跳过而非崩溃", async () => {
		mockFetch.mockResolvedValue(
			okResponse({ data: [{ id: "m1" }, null, 42, "m2", {}] }),
		);
		await expect(
			fetchProviderModels("https://api.deepseek.com/v1", "sk"),
		).resolves.toEqual(["m1"]);
	});
});

/** 一份合法厂商配置（对象形态） */
const providerObject = {
	openai: {
		name: "OpenAI",
		baseUrl: "https://api.openai.test/v1",
		apiKey: "sk-test",
		default: true,
		models: {
			"gpt-4o": { name: "GPT-4o", default: true, contextLimit: 128000 },
			"gpt-4o-mini": { toolCalls: true },
		},
	},
};

describe("getAiProviderList", () => {
	it("未配置时返回空数组", async () => {
		mockGetConfig.mockResolvedValue("");

		expect(await getAiProviderList()).toEqual([]);
	});

	it("对象配置归一化为视图数组（附模型列表）", async () => {
		mockGetConfig.mockResolvedValue(JSON.stringify(providerObject));

		const list = await getAiProviderList();

		expect(list).toHaveLength(1);
		expect(list[0]).toMatchObject({
			id: "openai",
			name: "OpenAI",
			baseUrl: "https://api.openai.test/v1",
			default: true,
		});
		expect(list[0].models.map((m) => m.id)).toEqual(["gpt-4o", "gpt-4o-mini"]);
		expect(list[0].models[0]).toMatchObject({
			id: "gpt-4o",
			name: "GPT-4o",
			contextLimit: 128000,
		});
	});

	it("首版数组存量配置迁移为对象视图", async () => {
		mockGetConfig.mockResolvedValue(
			JSON.stringify([
				{
					id: "legacy",
					name: "旧厂商",
					baseUrl: "https://api.legacy.test",
					apiKey: "sk-legacy",
					model: "legacy-model",
				},
			]),
		);

		const list = await getAiProviderList();

		expect(list).toHaveLength(1);
		expect(list[0].id).toBe("legacy");
		expect(list[0].models).toEqual([
			{ id: "legacy-model", name: "legacy-model", default: true },
		]);
	});

	it("JSON 解析失败时降级为空数组并告警", async () => {
		mockGetConfig.mockResolvedValue("{不是 JSON");

		expect(await getAiProviderList()).toEqual([]);
		expect(logger.warn).toHaveBeenCalled();
	});

	it("合法 JSON 但非对象时降级为空数组", async () => {
		mockGetConfig.mockResolvedValue(JSON.stringify("字符串"));

		expect(await getAiProviderList()).toEqual([]);
	});

	it("含非法 id 的厂商被跳过", async () => {
		mockGetConfig.mockResolvedValue(
			JSON.stringify({
				"bad/id": providerObject.openai,
				openai: providerObject.openai,
			}),
		);

		const list = await getAiProviderList();

		expect(list.map((p) => p.id)).toEqual(["openai"]);
		expect(logger.warn).toHaveBeenCalled();
	});

	it("配置项缺字段的厂商被跳过", async () => {
		mockGetConfig.mockResolvedValue(
			JSON.stringify({
				broken: { name: "缺 baseUrl", apiKey: "sk", models: {} },
			}),
		);

		expect(await getAiProviderList()).toEqual([]);
	});
});

describe("saveAiProviderList", () => {
	beforeEach(() => {
		mockUpsertConfig.mockReset();
		mockUpsertConfig.mockResolvedValue(undefined);
	});

	it("校验通过后整体覆盖写入 ai_providers 配置键", async () => {
		await saveAiProviderList(providerObject);

		expect(mockUpsertConfig).toHaveBeenCalledTimes(1);
		const [key, value, , valueType, groupName, clientVisible] =
			mockUpsertConfig.mock.calls[0];
		expect(key).toBe("ai_providers");
		expect(valueType).toBe("json");
		expect(groupName).toBe("AI设置");
		expect(clientVisible).toBe(false);
		// 落库值为校验后的对象 JSON
		expect(JSON.parse(value)).toEqual(providerObject);
	});

	it("空对象可保存（等价清空厂商列表）", async () => {
		await saveAiProviderList({});

		expect(JSON.parse(mockUpsertConfig.mock.calls[0][1])).toEqual({});
	});

	it("缺必填字段时抛出校验错误且不写配置", async () => {
		await expect(
			saveAiProviderList({
				openai: { name: "OpenAI", baseUrl: "" },
			} as never),
		).rejects.toThrow();
		expect(mockUpsertConfig).not.toHaveBeenCalled();
	});

	it("非法模型能力取值时抛出校验错误", async () => {
		await expect(
			saveAiProviderList({
				openai: {
					name: "OpenAI",
					baseUrl: "https://api.test",
					apiKey: "sk",
					models: { m: { input: ["audio"] } },
				},
			} as never),
		).rejects.toThrow();
		expect(mockUpsertConfig).not.toHaveBeenCalled();
	});
});
