/**
 * User Agent 解析（纯字符串匹配，零依赖、同构）
 * 客户端埋点与「服务端可信埋点」共用同一套解析口径，避免同一事件在两侧落到不同维度值
 */

/** 解析浏览器名称 + 主版本号（无法识别返回 Unknown） */
export function parseBrowser(ua: string): string {
	if (/Edg\//.test(ua)) {
		const m = ua.match(/Edg\/(\d+)/);
		return m ? `Edge ${m[1]}` : "Edge";
	}
	if (/Chrome\//.test(ua) && !/OPR\//.test(ua)) {
		const m = ua.match(/Chrome\/(\d+)/);
		return m ? `Chrome ${m[1]}` : "Chrome";
	}
	if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) {
		const m = ua.match(/Version\/(\d+)/);
		return m ? `Safari ${m[1]}` : "Safari";
	}
	if (/Firefox\//.test(ua)) {
		const m = ua.match(/Firefox\/(\d+)/);
		return m ? `Firefox ${m[1]}` : "Firefox";
	}
	if (/OPR\//.test(ua)) {
		const m = ua.match(/OPR\/(\d+)/);
		return m ? `Opera ${m[1]}` : "Opera";
	}
	return "Unknown";
}

/** 解析操作系统名称与版本（无法识别返回 Unknown） */
export function parseOS(ua: string): string {
	if (/Windows NT 10/.test(ua)) return "Windows 10/11";
	if (/Windows NT 6\.3/.test(ua)) return "Windows 8.1";
	if (/Windows NT 6\.1/.test(ua)) return "Windows 7";
	if (/Windows/.test(ua)) return "Windows";
	if (/iPhone|iPad|iPod/.test(ua)) {
		const m = ua.match(/OS (\d+_\d+)/);
		return m ? `iOS ${m[1].replace("_", ".")}` : "iOS";
	}
	if (/Android/.test(ua)) {
		const m = ua.match(/Android (\d+[._]\d*)/);
		return m ? `Android ${m[1]}` : "Android";
	}
	if (/Mac OS X/.test(ua)) {
		const m = ua.match(/Mac OS X (\d+[._]\d+)/);
		return m ? `macOS ${m[1].replace("_", ".")}` : "macOS";
	}
	if (/Linux/.test(ua)) return "Linux";
	return "Unknown";
}

/** 解析设备类型：Tablet / Mobile / Desktop */
export function parseDeviceType(ua: string): string {
	if (
		/iPad|Tablet|PlayBook/.test(ua) ||
		(/Android/.test(ua) && !/Mobi/.test(ua))
	) {
		return "Tablet";
	}
	if (/Mobi|Android|iPhone|iPod/.test(ua)) {
		return "Mobile";
	}
	return "Desktop";
}
