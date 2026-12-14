/**
 * 埋点分类常量：事件名、属性键、交互目标与来源区域的单一来源
 *
 * 服务端只接收已注册进元事件 / 元属性的名称，未注册的会**丢弃整条事件**，因此名称不手写：
 * 客户端 SDK 与服务端校验共用此模块（置于 `src/constants` 而非客户端层，服务端才无需跨层引用），
 * 预置清单见 `services/track/track.meta.ts`，两侧一致性由该模块 `__tests__/track.taxonomy.test.ts`
 * 与 `__tests__/track-guard.test.ts` 守门。
 *
 * 本模块零依赖（不引客户端 SDK、不读环境），客户端与服务端均可安全引用。
 */

/** 事件名（与 `PRESET_EVENTS` 的 name 一一对应） */
export const TRACK_EVENTS = {
	pageView: "PageView",
	formSubmit: "FormSubmit",
	login: "Login",
	register: "Register",
	logout: "Logout",
	click: "Click",
	interact: "Interact",
} as const;

/** 属性键（与 `PRESET_PROPERTIES` 的 key 一一对应） */
export const TRACK_PROPERTIES = {
	/** 交互目标：区分具体动作，见 TRACK_TARGETS */
	target: "target",
	/** 来源区域：交互发生在页面哪一块，见 TRACK_SOURCES */
	source: "source",
	/** 同一目标下的细分标识（如导航项名称） */
	label: "label",
	/** 交互结果：success / failed */
	result: "result",
	/** 表单名称 */
	formName: "form_name",
} as const;

/**
 * 交互目标：`Click` / `Interact` 靠它区分具体动作
 *
 * 新增交互时先在这里登记，再在调用处引用；不要临时拼字符串——拼错不会报错，
 * 而服务端对未注册属性键是丢弃整条事件。
 * 只登记已接入的目标：未接入的值会让下一个读代码的人误以为已经埋了。
 */
export const TRACK_TARGETS = {
	navLink: "nav_link",
	loginEntry: "login_entry",
	portalEntry: "portal_entry",
	messageCenter: "message_center",
	languageToggle: "language_toggle",
	mobileMenu: "mobile_menu",
	messageRead: "message_read",
	messageReadAll: "message_read_all",
} as const;

/** 来源区域：交互发生在页面的哪一块 */
export const TRACK_SOURCES = {
	header: "header",
	mobileMenu: "mobile_menu",
	footer: "footer",
	page: "page",
} as const;

/** 事件名枚举 */
export type TrackEventName = (typeof TRACK_EVENTS)[keyof typeof TRACK_EVENTS];

/** 交互目标枚举 */
export type TrackTarget = (typeof TRACK_TARGETS)[keyof typeof TRACK_TARGETS];

/** 来源区域枚举 */
export type TrackSource = (typeof TRACK_SOURCES)[keyof typeof TRACK_SOURCES];
