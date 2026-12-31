import { beginLogin, inWechat } from "../../services/official";
import { View, Text, Button, CheckboxGroup, Checkbox } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useEffect, useState } from "react";
import { loginWithPhoneCode } from "../../services/auth";
import { navigateToPage } from "../../utils/tab-nav";
import "./login-modal.scss";

type LoginModalProps = {
  /** 是否展示弹层 */
  visible: boolean;
  /** 关闭弹层 */
  onClose: () => void;
  /** 登录成功 */
  onLoginSuccess?: () => void;
};

/**
 * 仅通过「手机号快速验证」登录：勾选协议后点「授权手机号登录」，
 * 将 getPhoneNumber 的 code 发往服务端换手机号并登录；新手机号即新建用户。
 * @see https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/getPhoneNumber.html
 */
export const LoginModal = (props: LoginModalProps) => {
  const { visible, onClose, onLoginSuccess } = props;
  const [isAgreementChecked, setIsAgreementChecked] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (visible) {
      setIsAgreementChecked(false);
    }
  }, [visible]);

  useEffect(() => {
    let cancelled = false;
    const applyHidden = (hidden: boolean) => {
      const page = Taro.getCurrentInstance().page as
        | { getTabBar?: () => { setHidden?: (hidden: boolean) => void } }
        | undefined;
      page?.getTabBar?.()?.setHidden?.(hidden);
    };
    applyHidden(visible);
    const timer = setTimeout(() => {
      if (!cancelled) {
        applyHidden(visible);
      }
    }, 50);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      applyHidden(false);
    };
  }, [visible]);

  if (!visible) {
    return null;
  }

  const handleToggleAgreement = () => {
    setIsAgreementChecked((prev) => !prev);
  };

  const handleOpenAgreement = () => {
    void navigateToPage("/pages/agreement/index");
  };

  const handleNeedAgreement = () => {
    void Taro.showToast({ title: "请先勾选协议并确认已满18周岁", icon: "none" });
  };

  const handleGetPhoneNumber = async (e: { detail: { code?: string; errMsg?: string } }) => {
    if (!isAgreementChecked) {
      handleNeedAgreement();
      return;
    }

    const phoneCode = e.detail?.code;
    if (!phoneCode) {
      void Taro.showToast({ title: "需要授权手机号才能登录", icon: "none" });
      return;
    }

    setIsSubmitting(true);
    try {
      const wxLoginCode = await new Promise<string>((resolve) => {
        Taro.login({
          success: (res) => resolve(String(res.code ?? "")),
          fail: () => resolve("")
        });
      });

      await loginWithPhoneCode(phoneCode, wxLoginCode || undefined);
      void Taro.showToast({ title: "登录成功", icon: "success" });
      onLoginSuccess?.();
      onClose();
    } catch (error) {
      const message = error instanceof Error ? error.message : "登录失败";
      void Taro.showToast({ title: message, icon: "none" });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (process.env.TARO_ENV === "h5") {
    const wechat = inWechat();
    return (
      <View className="loginModal loginPrompt">
        <View className="loginModal__mask" onClick={onClose} />
        <View className="loginModal__panel">
          <View className="loginModal__content">
            <View className="loginPrompt__icon" aria-hidden="true" />
            <Text className="loginPrompt__title">{wechat ? "微信登录" : "请在微信中登录"}</Text>
            <Text className="loginModal__intro">
              {wechat
                ? "同意用户协议与隐私说明并确认已满18岁后，使用微信登录。首次登录将创建独立服务号账号。"
                : "在微信中打开此页面即可登录。暂时不登录，也可以继续浏览服务。"}
            </Text>
            {wechat && (
              <>
                <Text className="loginModal__link" onClick={handleOpenAgreement}>
                  查看协议与隐私说明
                </Text>
                <Button
                  className="loginModal__btn loginModal__btn--primary"
                  onClick={() => void beginLogin()}
                >
                  同意并微信登录
                </Button>
              </>
            )}
            <Button
              className={
                wechat
                  ? "loginModal__btn loginModal__btn--ghost"
                  : "loginModal__btn loginModal__btn--primary"
              }
              onClick={onClose}
            >
              {wechat ? "暂不登录" : "知道了"}
            </Button>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View className="loginModal">
      <View className="loginModal__mask" onClick={onClose} aria-label="关闭登录" />
      <View className="loginModal__panel">
        <View className="loginModal__content">
          <Text className="loginModal__intro">
            欢迎使用澜动电竞小程序。根据法律要求，使用前请仔细阅读
          </Text>
          <View className="loginModal__links">
            <Text className="loginModal__link" onClick={handleOpenAgreement}>
              《用户服务协议与隐私说明》
            </Text>
          </View>
          <Text className="loginModal__tip">
            登录仅支持手机号验证：勾选协议后点击下方按钮授权，新用户将自动注册。
          </Text>
          <Text className="loginModal__ageTip">
            未满18周岁禁止下单，登录即表示您确认本人已满18周岁。
          </Text>

          <View className="loginModal__checkRow">
            <CheckboxGroup
              onChange={(e) => setIsAgreementChecked(e.detail.value.includes("agreement"))}
            >
              <Checkbox
                value="agreement"
                checked={isAgreementChecked}
                className="loginModal__checkbox"
                color="#a78bfa"
              />
            </CheckboxGroup>
            <Text className="loginModal__checkLabel" onClick={handleToggleAgreement}>
              我已阅读并同意上述协议，并确认本人已满18周岁
            </Text>
          </View>
        </View>

        <View className="loginModal__actions">
          <Button className="loginModal__btn loginModal__btn--ghost" onClick={onClose}>
            不同意
          </Button>
          {isAgreementChecked ? (
            <Button
              className="loginModal__btn loginModal__btn--primary"
              openType="getPhoneNumber"
              loading={isSubmitting}
              disabled={isSubmitting}
              onGetPhoneNumber={(e) => void handleGetPhoneNumber(e)}
            >
              授权手机号登录
            </Button>
          ) : (
            <Button
              className="loginModal__btn loginModal__btn--primary"
              onClick={handleNeedAgreement}
            >
              授权手机号登录
            </Button>
          )}
        </View>
      </View>
    </View>
  );
};
