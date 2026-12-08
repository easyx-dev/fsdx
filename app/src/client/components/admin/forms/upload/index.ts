/**
 * 上传组件桶：统一导出文件上传、图片上传（业务壳）与上传前图片压缩方法
 */
export { FileUpload } from "./FileUpload";
export { ImageUpload } from "./ImageUpload";
export {
	type CompressImageOptions,
	compressImageForUpload,
	withImageCompression,
} from "./image-compress";
