/**
 * 邮箱验证码字段（antd）：验证码输入 + 获取验证码按钮（弹窗图片验证码）
 *
 * 与前台版本同流程：先通过图片验证码确认是真人，再发送邮箱验证码；
 * 图片验证码的获取与校验都走项目 SFn，失败经 callSfn 统一提示。
 */
import { ReloadOutlined } from "@ant-design/icons";
import { Button, Form, Input, Modal, Space, Typography } from "antd";
import { useCallback, useEffect, useState } from "react";
import {
	getImageCaptchaSFn,
	sendCaptchaWithImageVerificationSFn,
} from "#/client/sfns/captcha.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

interface CaptchaFieldProps {
	/** 邮箱地址（为空时不允许获取验证码） */
	email: string;
	/** 验证码值受控 */
	value?: string;
	onChange?: (value: string) => void;
	/** 非表单受控场景的提示回调（成功 / 失败） */
	onMessage?: (message: string) => void;
}

export function CaptchaField({
	email,
	value,
	onChange,
	onMessage,
}: CaptchaFieldProps) {
	const [modalOpen, setModalOpen] = useState(false);
	const [svg, setSvg] = useState("");
	const [token, setToken] = useState("");
	const [code, setCode] = useState("");
	const [loading, setLoading] = useState(false);
	const [verifying, setVerifying] = useState(false);

	const loadImage = useCallback(async () => {
		setLoading(true);
		const [result, err] = await sfnUnwrap(getImageCaptchaSFn(), {
			silent: Boolean(onMessage),
		});
		setLoading(false);
		if (err || !result) return;
		setSvg(result.svg);
		setToken(result.token);
		setCode("");
	}, [onMessage]);

	// 打开弹窗时拉取一张新的图片验证码
	useEffect(() => {
		if (modalOpen) void loadImage();
	}, [modalOpen, loadImage]);

	const openModal = () => {
		if (!email) {
			onMessage?.("请先输入邮箱");
			return;
		}
		setModalOpen(true);
	};

	const handleVerify = async () => {
		if (!code.trim()) {
			onMessage?.("请输入图片验证码");
			return;
		}
		setVerifying(true);
		const [result, err] = await sfnUnwrap(
			sendCaptchaWithImageVerificationSFn({
				data: { email, imageToken: token, imageCode: code.trim() },
			}),
			{ silent: Boolean(onMessage) },
		);
		setVerifying(false);
		if (err || !result) return;
		if (!result.success) {
			onMessage?.(result.message || "验证码校验失败");
			void loadImage();
			return;
		}
		setModalOpen(false);
		onMessage?.(result.message || "验证码已发送，请查收邮箱");
	};

	return (
		<>
			<Space.Compact style={{ width: "100%" }}>
				<Input
					value={value}
					onChange={(event) => onChange?.(event.target.value)}
					placeholder="邮箱验证码"
					maxLength={6}
					autoComplete="one-time-code"
				/>
				<Button onClick={openModal}>获取验证码</Button>
			</Space.Compact>

			<Modal
				open={modalOpen}
				title="请输入图片验证码"
				onCancel={() => setModalOpen(false)}
				onOk={() => void handleVerify()}
				confirmLoading={verifying}
				okText="确认并发送"
				destroyOnHidden
			>
				<Space direction="vertical" size={12} style={{ width: "100%" }}>
					<Typography.Text type="secondary">
						完成验证后，验证码将发送至 {email || "（未填写邮箱）"}
					</Typography.Text>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: 12,
							minHeight: 48,
						}}
					>
						<div
							// SVG 由服务端生成，内容可信；与前台版本同一渲染方式
							dangerouslySetInnerHTML={{ __html: svg }}
							style={{ lineHeight: 0 }}
						/>
						<Button
							type="text"
							icon={<ReloadOutlined />}
							loading={loading}
							onClick={() => void loadImage()}
						>
							换一张
						</Button>
					</div>
					<Form.Item style={{ marginBottom: 0 }}>
						<Input
							value={code}
							onChange={(event) => setCode(event.target.value)}
							placeholder="输入图片中的字符"
							maxLength={8}
							onPressEnter={() => void handleVerify()}
						/>
					</Form.Item>
				</Space>
			</Modal>
		</>
	);
}
