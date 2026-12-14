/**
 * 元属性管理路由共享 Server Function
 */
import { createServerFn } from "@tanstack/react-start";
import { adminPermGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import {
	propertyMetaCreateSchema,
	propertyMetaDeleteSchema,
	propertyMetaUpdateSchema,
} from "#/services/track/property-meta.schemas";
import {
	createTrackPropertyMeta,
	deleteTrackPropertyMeta,
	updateTrackPropertyMeta,
} from "#/services/track/track.server";

/** 数据类型常量由 constants 文件承载，此处转出以保证调用方 import 路径不变 */
export { PROPERTY_DATA_TYPES } from "./property-meta.constants";

/** 创建元属性 */
export const createPropertyMetaSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.TRACK_MANAGE)])
	.validator(propertyMetaCreateSchema)
	.handler(async ({ data }) => {
		const { key, ...input } = data;
		return createTrackPropertyMeta(key, input);
	});

/** 更新元属性 */
export const updatePropertyMetaSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.TRACK_MANAGE)])
	.validator(propertyMetaUpdateSchema)
	.handler(async ({ data }) => {
		const { key, ...input } = data;
		return updateTrackPropertyMeta(key, input);
	});

/** 删除元属性 */
export const deletePropertyMetaSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.TRACK_MANAGE)])
	.validator(propertyMetaDeleteSchema)
	.handler(async ({ data }) => deleteTrackPropertyMeta(data.key));
