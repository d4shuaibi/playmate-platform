import { uploadAvatar, miniImageSrc } from "../../services/mini-me";
import { View, Text, Input, Picker, Image, ScrollView } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useEffect, useMemo, useState } from "react";
import "./panel.scss";

import {
  applyWorkerJoin,
  fetchWorkerAssessmentOptions,
  fetchIdCardPreview,
  fetchWorkerJoinProgress,
  uploadIdCardPhoto,
  type WorkerAssessmentOption
} from "../../services";
import { getToken } from "../../utils/session";
import { navigateToPage } from "../../utils/tab-nav";

export type WorkerJoinSubmitResult = {
  status: string;
  refNo: string;
};

type WorkerJoinPageProps = {
  embedded?: boolean;
  onBack?: () => void;
  onSubmitted?: (result: WorkerJoinSubmitResult) => void;
};

type JoinDraft = {
  workerNickname: string;
  workerAvatar: string;
  bio: string;
  realName: string;
  age: string;
  phone: string;
  idNo: string;
  idCardFrontUrl: string;
  idCardBackUrl: string;
  assessmentType: string;
};

/** 每一面独立加载。用户重拍后，旧请求即使迟到也不能覆盖本地新照片。 */
function CardPhoto({ side, localPath }: { side: "front" | "back"; localPath: string }) {
  const [source, setSource] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (localPath) return;
    let active = true;
    setFailed(false);
    setSource("");
    void fetchIdCardPreview(side).then(
      (src) => {
        if (active) setSource(src);
      },
      () => {
        if (active) setFailed(true);
      }
    );
    return () => {
      active = false;
    };
  }, [side, localPath, attempt]);

  const label = side === "front" ? "人像面" : "国徽面";
  if (localPath)
    return <Image className="workerJoin__idCardPreview" src={localPath} mode="aspectFit" />;
  if (failed)
    return (
      <View
        className="workerJoin__previewRetry"
        onClick={(event) => {
          event.stopPropagation();
          setAttempt((value) => value + 1);
        }}
      >
        <Text>{label}预览失败</Text>
        <Text>点击重试</Text>
      </View>
    );
  if (!source) return <Text className="workerJoin__idCardBoxText">{label}加载中…</Text>;
  return (
    <Image
      className="workerJoin__idCardPreview"
      src={source}
      mode="aspectFit"
      onError={() => setFailed(true)}
    />
  );
}

const WorkerJoinPage = ({ embedded = false, onBack, onSubmitted }: WorkerJoinPageProps) => {
  const menu = process.env.TARO_ENV === "h5" ? { top: 0 } : Taro.getMenuButtonBoundingClientRect();
  const [submitting, setSubmitting] = useState(false);
  const [assessmentOptions, setAssessmentOptions] = useState<WorkerAssessmentOption[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [draft, setDraft] = useState<JoinDraft>({
    workerNickname: "",
    workerAvatar: "",
    bio: "",
    realName: "",
    age: "",
    phone: "",
    idNo: "",
    idCardFrontUrl: "",
    idCardBackUrl: "",
    assessmentType: ""
  });
  const [consent, setConsent] = useState(false);
  const [frontRead, setFrontRead] = useState(false);
  const [cardNotes, setCardNotes] = useState({ front: "", back: "" });
  const [preview, setPreview] = useState({ front: "", back: "" });
  const [uploadingFront, setUploadingFront] = useState(false);
  const [uploadingBack, setUploadingBack] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        setOptionsLoading(true);
        const items = await fetchWorkerAssessmentOptions();
        const filtered = items.filter((o) => !o.disabled);
        setAssessmentOptions(filtered);
        setDraft((prev) => {
          const keep =
            prev.assessmentType && filtered.some((option) => option.value === prev.assessmentType);
          return {
            ...prev,
            assessmentType: keep ? prev.assessmentType : (filtered[0]?.value ?? "")
          };
        });
        if (!getToken()) return;
        try {
          const progress = await fetchWorkerJoinProgress();
          if (progress?.status !== "rejected") return;
          setDraft((prev) => {
            const echoedType = progress.assessmentType;
            const keepEchoed =
              !!echoedType && filtered.some((option) => option.value === echoedType);
            return {
              workerNickname: progress.workerNickname ?? "",
              workerAvatar: progress.workerAvatar ?? "",
              bio: progress.bio ?? "",
              realName: progress.realName ?? "",
              age: progress.age ? String(progress.age) : "",
              phone: progress.phone ?? "",
              idNo: progress.idNo ?? "",
              idCardFrontUrl: progress.idCardFrontUrl ?? "",
              idCardBackUrl: progress.idCardBackUrl ?? "",
              assessmentType: keepEchoed ? echoedType : prev.assessmentType
            };
          });
          setCardNotes({
            front: progress.idCardFrontUrl ? "已保留上次人像面，可点击重拍" : "",
            back: progress.idCardBackUrl ? "已保留上次国徽面，可点击重拍" : ""
          });
        } catch {
          /* 回显失败时仍可重新填写 */
        }
      } catch (error: unknown) {
        void Taro.showToast({
          title: error instanceof Error ? error.message : "考核类型加载失败",
          icon: "none"
        });
        setAssessmentOptions([]);
      } finally {
        setOptionsLoading(false);
      }
    })();
  }, []);

  const assessmentIndex = useMemo(() => {
    const idx = assessmentOptions.findIndex((item) => item.value === draft.assessmentType);
    return idx >= 0 ? idx : 0;
  }, [draft.assessmentType, assessmentOptions]);

  const selectedAssessmentLabel = useMemo(() => {
    const selected = assessmentOptions.find((item) => item.value === draft.assessmentType);
    return selected?.label ?? (optionsLoading ? "加载考核类型…" : "请选择考核类型");
  }, [draft.assessmentType, assessmentOptions, optionsLoading]);

  const [avatarBusy, setAvatarBusy] = useState(false);
  async function chooseAvatar() {
    if (avatarBusy || submitting) return;
    setAvatarBusy(true);
    try {
      const picked = await Taro.chooseImage({ count: 1, sizeType: ["compressed"] });
      const workerAvatar = await uploadAvatar(picked.tempFilePaths[0]);
      setDraft((old) => ({ ...old, workerAvatar }));
    } catch (e) {
      if (!String((e as { errMsg?: string })?.errMsg).includes("cancel"))
        void Taro.showToast({ title: "头像上传失败，请重试", icon: "none" });
    } finally {
      setAvatarBusy(false);
    }
  }
  const canSubmit = useMemo(() => {
    if (!draft.workerNickname.trim()) return false;
    if (!draft.realName.trim()) return false;
    if (!draft.age.trim()) return false;
    if (!draft.phone.trim()) return false;
    if (!draft.idNo.trim()) return false;
    if (!draft.idCardFrontUrl.trim()) return false;
    if (!draft.idCardBackUrl.trim()) return false;
    if (!draft.assessmentType.trim()) return false;
    if (assessmentOptions.length === 0) return false;
    return true;
  }, [draft, assessmentOptions.length]);

  const handleChooseIdCardPhoto = (side: "front" | "back") => {
    if (optionsLoading || submitting || uploadingFront || uploadingBack) return;
    void (async () => {
      try {
        if (!consent) {
          const answer = await Taro.showModal({
            title: "身份证识别授权",
            content:
              "为核对入驻资格，我们会将身份证照片提交腾讯云 OCR 识别姓名、证件号、出生日期、签发机关和有效期，并保存证件和结果供平台客服审核。拒绝后无法继续上传。",
            confirmText: "同意识别",
            cancelText: "暂不上传"
          });
          if (!answer.confirm) return;
          setConsent(true);
        }
        const chosen = await Taro.chooseImage({
          count: 1,
          sizeType: ["compressed"],
          sourceType: ["album", "camera"]
        });
        const tempPath = chosen.tempFilePaths?.[0];
        if (!tempPath) return;

        if (side === "front") setUploadingFront(true);
        else setUploadingBack(true);

        const { url, scan } = await uploadIdCardPhoto(tempPath, side, chosen.tempFiles?.[0]?.size);
        if (side === "front") setFrontRead(!scan.manual);
        setCardNotes((prev) => ({
          ...prev,
          [side]: scan.manual
            ? side === "front"
              ? "人像面识别异常，请手填资料交客服复核"
              : "国徽面识别异常，须客服核实有效期"
            : side === "front"
              ? "姓名、身份证号和年龄已填写，请核对"
              : scan.authority + " · " + scan.validDate
        }));
        setPreview((prev) => ({ ...prev, [side]: tempPath }));
        setDraft((prev) => ({
          ...prev,
          ...(side === "front"
            ? { realName: scan.realName ?? "", age: String(scan.age ?? ""), idNo: scan.idNo ?? "" }
            : {}),
          [side === "front" ? "idCardFrontUrl" : "idCardBackUrl"]: url
        }));
      } catch (error) {
        const reason = String((error as { errMsg?: string })?.errMsg ?? "");
        if (/cancel/i.test(reason)) return;
        void Taro.showModal({
          title: side === "front" ? "正面上传失败" : "反面上传失败",
          content: error instanceof Error ? error.message : "无法选择图片，请检查相册或相机权限",
          showCancel: false
        });
      } finally {
        if (side === "front") setUploadingFront(false);
        else setUploadingBack(false);
      }
    })();
  };

  const handleGoBack = () => {
    if (embedded) {
      onBack?.();
      return;
    }
    const pages = Taro.getCurrentPages();
    if (pages.length > 1) {
      void Taro.navigateBack();
      return;
    }
    void Taro.switchTab({ url: "/pages/me/index" });
  };

  const handleSubmit = () => {
    if (avatarBusy) return void Taro.showToast({ title: "请等待头像上传完成", icon: "none" });
    const size = Array.from(draft.workerNickname.trim()).length;
    if (size < 2 || size > 12)
      return void Taro.showToast({ title: "打手昵称请填写 2～12 个字符", icon: "none" });
    if (uploadingFront || uploadingBack)
      return void Taro.showToast({ title: "请等待证件照上传完成", icon: "none" });
    if (!canSubmit) {
      void Taro.showToast({ title: "请完善入驻资料", icon: "none" });
      return;
    }
    if (!getToken()) {
      void Taro.showToast({ title: "请先登录后再提交申请", icon: "none" });
      return;
    }
    if (submitting) return;

    setSubmitting(true);
    void (async () => {
      try {
        const result = await applyWorkerJoin({
          workerNickname: draft.workerNickname.trim(),
          workerAvatar: draft.workerAvatar,
          bio: draft.bio.trim(),
          realName: draft.realName.trim(),
          age: Number(draft.age),
          phone: draft.phone.trim(),
          idNo: draft.idNo.trim(),
          idCardFrontUrl: draft.idCardFrontUrl.trim(),
          idCardBackUrl: draft.idCardBackUrl.trim(),
          assessmentType: draft.assessmentType.trim()
        });
        void Taro.showToast({ title: "已提交申请", icon: "none" });
        if (embedded) {
          onSubmitted?.({ status: result.status, refNo: result.refNo });
          return;
        }
        void navigateToPage(
          `/pages/worker-join-progress/index?status=${encodeURIComponent(result.status)}&ref=${encodeURIComponent(result.refNo)}`
        );
      } catch (error) {
        void Taro.showToast({
          title: error instanceof Error ? error.message : "提交失败，请稍后重试",
          icon: "none"
        });
      } finally {
        setSubmitting(false);
      }
    })();
  };

  const pickerRange = assessmentOptions.map((item) => item.label);

  const formBody = (
    <>
      <View className="workerJoin__content">
        <View className="workerJoin__hero">
          <View className="workerJoin__heroAccent" />
          <View className="workerJoin__heroTitleWrap">
            <Text className="workerJoin__heroTitle">入驻资料填写</Text>
          </View>
          <View className="workerJoin__heroDescWrap">
            <Text className="workerJoin__heroDesc">
              请确保提交信息的真实性，我们将于 24 小时内完成审核。
            </Text>
          </View>
        </View>

        <View className="workerJoin__form">
          <View className="workerJoin__field">
            <Text className="workerJoin__label">打手昵称（公开，必填）</Text>
            <Input
              className="workerJoin__input"
              placeholder="2～12 字，请勿使用真实姓名"
              value={draft.workerNickname}
              onInput={(e) => {
                const workerNickname = e.detail.value;
                setDraft((old) => ({ ...old, workerNickname }));
              }}
            />
          </View>
          <View className="workerJoin__field" onClick={chooseAvatar}>
            <Text className="workerJoin__label">打手头像（公开，选填）</Text>
            <View
              style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
                color: "#ceb6ff",
                fontSize: "14px",
                marginTop: "8px"
              }}
            >
              {draft.workerAvatar && (
                <Image
                  style={{ width: "48px", height: "48px", borderRadius: "50%" }}
                  mode="aspectFill"
                  src={miniImageSrc(draft.workerAvatar)}
                />
              )}
              {avatarBusy ? "上传中…" : draft.workerAvatar ? "更换头像" : "＋ 上传头像"}
            </View>
          </View>
          <View className="workerJoin__field">
            <Text className="workerJoin__label">个人简介（公开，选填，限 100 字）</Text>
            <Input
              className="workerJoin__input"
              maxlength={100}
              placeholder="介绍擅长的地图、玩法或风格"
              value={draft.bio}
              onInput={(e) => {
                const bio = e.detail.value;
                setDraft((old) => ({ ...old, bio }));
              }}
            />
          </View>
          <Text style={{ fontSize: "12px", color: "#b7aec9" }}>
            请勿在公开资料中填写联系方式。审核通过后如需修改，请联系客服。
          </Text>
          <View className="workerJoin__field">
            <Text className="workerJoin__label">身份证照片</Text>
            <View className="workerJoin__idCardRow">
              <View
                className="workerJoin__idCardBox"
                onClick={() => handleChooseIdCardPhoto("front")}
                aria-label="上传身份证正面照片"
              >
                {draft.idCardFrontUrl ? (
                  <>
                    <CardPhoto side="front" localPath={preview.front} />
                    <View className="workerJoin__idCardBoxMask">
                      <Text className="workerJoin__idCardBoxMaskText">
                        {uploadingFront ? "识别中…" : "重新上传"}
                      </Text>
                    </View>
                  </>
                ) : (
                  <>
                    <Text className="workerJoin__idCardBoxIcon">+</Text>
                    <Text className="workerJoin__idCardBoxText">
                      {uploadingFront ? "识别中…" : "正面 · 人像面"}
                    </Text>
                  </>
                )}
              </View>
              <View
                className="workerJoin__idCardBox"
                onClick={() => handleChooseIdCardPhoto("back")}
                aria-label="上传身份证反面照片"
              >
                {draft.idCardBackUrl ? (
                  <>
                    <CardPhoto side="back" localPath={preview.back} />
                    <View className="workerJoin__idCardBoxMask">
                      <Text className="workerJoin__idCardBoxMaskText">
                        {uploadingBack ? "识别中…" : "重新上传"}
                      </Text>
                    </View>
                  </>
                ) : (
                  <>
                    <Text className="workerJoin__idCardBoxIcon">+</Text>
                    <Text className="workerJoin__idCardBoxText">
                      {uploadingBack ? "识别中…" : "反面 · 国徽面"}
                    </Text>
                  </>
                )}
              </View>
            </View>
          </View>

          <Text
            style={{ display: "block", color: "#cfc4ef", fontSize: "13px", lineHeight: "20px" }}
          >
            {[cardNotes.front, cardNotes.back].filter(Boolean).join(" · ") ||
              "请先上传身份证，自动填写资料后核对。如有误请重拍。"}
          </Text>
          <View className="workerJoin__field">
            <Text className="workerJoin__label">真实姓名</Text>
            <Input
              id="worker-join-realName"
              disabled={frontRead}
              name="realName"
              className="workerJoin__input"
              type="text"
              value={draft.realName}
              onInput={(e) =>
                setDraft((prev) => ({ ...prev, realName: String(e.detail.value ?? "") }))
              }
              placeholder="请输入姓名"
              placeholderClass="workerJoin__placeholder"
              aria-label="输入真实姓名"
            />
          </View>

          <View className="workerJoin__field">
            <Text className="workerJoin__label">年龄</Text>
            <Input
              id="worker-join-age"
              disabled={frontRead}
              name="age"
              className="workerJoin__input"
              type="number"
              value={draft.age}
              onInput={(e) => setDraft((prev) => ({ ...prev, age: String(e.detail.value ?? "") }))}
              placeholder="请输入您的真实年龄"
              placeholderClass="workerJoin__placeholder"
              aria-label="输入年龄"
            />
          </View>

          <View className="workerJoin__field">
            <Text className="workerJoin__label">手机号码</Text>
            <View className="workerJoin__phoneRow">
              <Text className="workerJoin__phonePrefix">+86</Text>
              <Input
                id="worker-join-phone"
                name="phone"
                className="workerJoin__input workerJoin__input--phone"
                type="text"
                value={draft.phone}
                onInput={(e) =>
                  setDraft((prev) => ({ ...prev, phone: String(e.detail.value ?? "") }))
                }
                placeholder="请输入手机号"
                placeholderClass="workerJoin__placeholder"
                aria-label="输入手机号码"
              />
            </View>
          </View>

          <View className="workerJoin__field">
            <Text className="workerJoin__label">身份证号</Text>
            <Input
              id="worker-join-idNo"
              disabled={frontRead}
              name="idNo"
              className="workerJoin__input"
              type="idcard"
              value={draft.idNo}
              onInput={(e) => setDraft((prev) => ({ ...prev, idNo: String(e.detail.value ?? "") }))}
              placeholder="请输入18位身份证号码"
              placeholderClass="workerJoin__placeholder"
              aria-label="输入身份证号"
            />
          </View>

          <View className="workerJoin__field">
            <Text className="workerJoin__label">考核项目 · 客服审核定档</Text>
            <Text
              style={{ display: "block", fontSize: "13px", color: "#c8c2da", lineHeight: "1.65" }}
            >
              普通档平台抽成 20%，顶级档 15%。每笔结单收益优先抵扣押金，累计补足 300
              元后剩余可提现。
            </Text>
            <Picker
              mode="selector"
              range={pickerRange.length > 0 ? pickerRange : ["暂无选项"]}
              value={pickerRange.length > 0 ? assessmentIndex : 0}
              disabled={pickerRange.length === 0}
              onChange={(e) => {
                const index = Number(e.detail.value);
                const option = assessmentOptions[index];
                setDraft((prev) => ({ ...prev, assessmentType: option?.value ?? "" }));
              }}
            >
              <View className="workerJoin__select">
                <Text
                  className={`workerJoin__selectText ${
                    draft.assessmentType ? "workerJoin__selectText--active" : ""
                  }`}
                >
                  {selectedAssessmentLabel}
                </Text>
                <Text className="workerJoin__selectArrow">⌄</Text>
              </View>
            </Picker>
          </View>
        </View>
      </View>

      <View className="workerJoin__footer">
        <View className="workerJoin__agreementHintWrap">
          <Text className="workerJoin__agreementHint">
            点击提交即表示您同意《打手服务协议》及《隐私条款》，我们将严格保护您的个人隐私安全。
          </Text>
        </View>
        <View
          className={`workerJoin__submitBtn ${canSubmit && !submitting ? "workerJoin__submitBtn--active" : ""}`}
          onClick={handleSubmit}
          aria-label="提交打手入驻申请"
        >
          <Text className="workerJoin__submitBtnText">{submitting ? "提交中..." : "提交申请"}</Text>
        </View>
      </View>
    </>
  );

  return (
    <View className={`workerJoin ${embedded ? "workerJoin--embedded" : ""}`}>
      <View
        className="workerJoin__topBar"
        style={embedded ? undefined : { paddingTop: Math.max(8, menu.top || 0) + "px" }}
      >
        <View className="workerJoin__topLeft">
          <View className="workerJoin__iconBtn" onClick={handleGoBack} aria-label="返回上一页">
            <Text className="workerJoin__iconText">←</Text>
          </View>
          <Text className="workerJoin__topTitle">打手入驻</Text>
        </View>
      </View>

      {embedded ? (
        <ScrollView className="workerJoin__scroll" scrollY enhanced showScrollbar={false}>
          {formBody}
        </ScrollView>
      ) : (
        formBody
      )}
    </View>
  );
};

export default WorkerJoinPage;
