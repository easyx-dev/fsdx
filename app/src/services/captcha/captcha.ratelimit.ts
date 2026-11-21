/**
 * 验证码与登录的滥用防护：内存计数限流（单实例架构，重启归零）
 *
 * 覆盖三条真实滥用路径：
 * 1. 图片验证码获取——公开接口且每次渲染 SVG + 落一行库，不设限即可被批量刷；
 * 2. 验证码发送——限流只按目标（邮箱）判定时，攻击者可对任意多个目标各发一条，消耗自家 SMTP 出口；
 * 3. 验证码试错——6 位数字若可无限尝试即等于免密凭证，而失败请求带的是错码、定位不到具体记录，
 *    只能按目标计数。
 *
 * 语义约定：`is*` 只读；`consume*` / `record*` 有副作用（占用配额 / 累加计数）。
 *
 * 体量控制：计数 key 由请求方输入（IP / token / 目标）决定，可被构造出大量互不相同的值。
 * 回收过期项是全量扫描，若挂在每次写入上，内存增长会直接变成「每请求 O(n) 扫描」——
 * 故每个计数桶都有条目上限，且回收按时间间隔节流。
 */
import { MemoryCache } from "@fsdx/lib/cache";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** 图片验证码获取限额（按 IP） */
export const IMAGE_CAPTCHA_LIMIT = {
	PER_MINUTE: 10,
	PER_HOUR: 60,
} as const;

/** 验证码发送限额（按 IP；目标维度的 60 秒间隔另在 captcha.server 内判定） */
export const CAPTCHA_SEND_IP_LIMIT = {
	PER_HOUR: 5,
	PER_DAY: 20,
} as const;

/** 单个验证码允许的试错次数：达上限后该目标在窗口内不再接受校验 */
export const VERIFY_FAILURE_LIMIT = {
	MAX: 5,
	WINDOW: 10 * MINUTE,
} as const;

/** 单个计数桶的条目上限：达到后不再收录新 key，该桶对新 key 降级为不计数（不放行内存无限增长） */
const MAX_ENTRIES = 20_000;

/** 过期项回收的最小间隔：全量扫描不挂在每次写入上 */
const CLEANUP_INTERVAL_MS = 60 * 1000;

/**
 * 计数桶：一组窗口共用的计数表 + 体量控制
 *
 * 上限与回收间隔都落在桶上而非单个 key 上——key 数量由请求方决定，只有桶级约束才有意义。
 */
class RateCounter {
	private readonly cache = new MemoryCache<number>();
	private lastCleanupAt = 0;

	/** 当前计数（只读，不累加） */
	peek(key: string): number {
		return this.cache.get(key) ?? 0;
	}

	/** 计数 +1；ttl 每次重置，窗口随最后一次写入滑动 */
	increment(key: string, ttl: number): void {
		this.cache.set(key, this.peek(key) + 1, ttl);
	}

	/** 是否还能收录该 key：达上限时按间隔回收过期项，回收后仍满则拒绝收录 */
	admit(key: string): boolean {
		if (this.cache.has(key)) return true;
		if (this.cache.size < MAX_ENTRIES) return true;
		const now = Date.now();
		if (now - this.lastCleanupAt >= CLEANUP_INTERVAL_MS) {
			this.lastCleanupAt = now;
			this.cache.cleanup();
		}
		return this.cache.size < MAX_ENTRIES;
	}

	remove(key: string): void {
		this.cache.delete(key);
	}

	clear(): void {
		this.cache.clear();
		this.lastCleanupAt = 0;
	}
}

/** 一个限流窗口：同一计数桶里的一个 key / 上限 / 窗口长度 */
interface LimitWindow {
	counter: RateCounter;
	key: string;
	max: number;
	ttl: number;
}

/**
 * 占用全部窗口各一次配额，返回是否已被任一窗口限流
 *
 * 先判后计数：任一窗口已满则原样拒绝、且不计入其它窗口——被拒请求不该白吃共享出口的长窗口
 * 额度（同一 NAT 出口上一阵突发不能把别人的当日配额打满）。
 */
function consume(windows: LimitWindow[]): boolean {
	if (windows.some((w) => w.counter.peek(w.key) >= w.max)) return true;
	for (const w of windows) {
		// 该桶已满员：本次不收录（不计数），限流在此 key 上降级
		if (!w.counter.admit(w.key)) continue;
		w.counter.increment(w.key, w.ttl);
	}
	return false;
}

const imageCaptchaCounter = new RateCounter();
const sendCounter = new RateCounter();
const verifyFailureCounter = new RateCounter();

/** 到当天 24:00 的剩余毫秒（日计数按自然日自动过期） */
function msUntilEndOfDay(): number {
	const now = new Date();
	const end = new Date(now);
	end.setHours(24, 0, 0, 0);
	return end.getTime() - now.getTime();
}

/** 试错计数的 key：失败请求定位不到具体验证码记录，只能按目标累计 */
function verifyKey(type: string, target: string): string {
	return `verify:${type}:${target}`;
}

/**
 * 检查并占用一次图片验证码获取配额（按 IP），返回是否超限
 *
 * 有副作用（占用配额）；IP 为空时放行：无 IP 无从计数，降级告警由 `getClientIp` 负责。
 */
export function consumeImageCaptchaQuota(ip: string | undefined): boolean {
	if (!ip) return false;
	return consume([
		{
			counter: imageCaptchaCounter,
			key: `img:min:${ip}`,
			max: IMAGE_CAPTCHA_LIMIT.PER_MINUTE,
			ttl: MINUTE,
		},
		{
			counter: imageCaptchaCounter,
			key: `img:hour:${ip}`,
			max: IMAGE_CAPTCHA_LIMIT.PER_HOUR,
			ttl: HOUR,
		},
	]);
}

/**
 * 检查并占用一次验证码发送配额（按 IP），返回是否超限
 *
 * 必须在「确认要发送」之后调用：目标维度的 60 秒间隔应先判定，否则被拒的请求会白吃 IP 配额。
 */
export function consumeSendQuota(ip: string | undefined): boolean {
	if (!ip) return false;
	return consume([
		{
			counter: sendCounter,
			key: `send:hour:${ip}`,
			max: CAPTCHA_SEND_IP_LIMIT.PER_HOUR,
			ttl: HOUR,
		},
		{
			counter: sendCounter,
			key: `send:day:${ip}`,
			max: CAPTCHA_SEND_IP_LIMIT.PER_DAY,
			ttl: msUntilEndOfDay(),
		},
	]);
}

/** 该目标的验证码校验是否已锁定（试错次数达上限） */
export function isVerifyLocked(type: string, target: string): boolean {
	return (
		verifyFailureCounter.peek(verifyKey(type, target)) >=
		VERIFY_FAILURE_LIMIT.MAX
	);
}

/** 记录一次校验失败（达上限后不再累加，窗口自然过期即解锁） */
export function recordVerifyFailure(type: string, target: string): void {
	const key = verifyKey(type, target);
	if (isVerifyLocked(type, target)) return;
	if (!verifyFailureCounter.admit(key)) return;
	verifyFailureCounter.increment(key, VERIFY_FAILURE_LIMIT.WINDOW);
}

/** 校验通过后清除该目标的失败计数（避免正常用户偶发输错后累积到锁定） */
export function clearVerifyFailures(type: string, target: string): void {
	verifyFailureCounter.remove(verifyKey(type, target));
}

/** 清空全部限流计数（测试用） */
export function clearRateLimits(): void {
	imageCaptchaCounter.clear();
	sendCounter.clear();
	verifyFailureCounter.clear();
}
