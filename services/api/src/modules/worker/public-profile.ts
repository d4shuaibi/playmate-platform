import { BadRequestException, ConflictException } from "@nestjs/common";
export type ProfileInput = {
  maps?: string;
  skills?: string;
  voice?: string;
  experience?: string;
  album?: string[];
  workerNickname?: string;
  workerAvatar?: string;
  bio?: string;
};
export const workerCode = (serial: number) => "DS" + (10000 + serial);

export function publicFields(input: ProfileInput, required = false) {
  const { workerNickname, workerAvatar, bio } = input;
  for (const value of [workerNickname, workerAvatar, bio]) {
    if (value !== undefined && typeof value !== "string")
      throw new BadRequestException("公开资料格式错误");
  }
  const name = workerNickname?.normalize("NFKC").trim();
  if (required || name !== undefined) {
    if (
      !name ||
      !/^([\p{L}\p{N}_·-]){2,12}$/u.test(name) ||
      /^DS\d+$/i.test(name) ||
      /\d{11}/.test(name)
    )
      throw new BadRequestException("昵称须为2～12个中英文、数字或 _ · -，不能使用编号或手机号");
  }
  const avatar = workerAvatar?.trim();
  if (
    avatar &&
    (avatar.length > 2048 ||
      !/^https?:\/\/[\w.:-]+\/api\/files\/(avatars|public|cos)\/[\w-]+$/.test(avatar))
  )
    throw new BadRequestException("请重新上传打手头像");
  const intro = bio?.trim();
  if (intro && (intro.length > 100 || /\d{11}/.test(intro)))
    throw new BadRequestException("简介限100字，请勿填写联系方式");
  const album = input.album;
  if (
    album !== undefined &&
    (!Array.isArray(album) ||
      album.length > 9 ||
      album.some(
        (url) =>
          typeof url !== "string" || !url || !publicFields({ workerAvatar: url }).workerAvatar
      ))
  )
    throw new BadRequestException("最多上传9张公开图片");
  const field = (v?: string) => {
    if (v === undefined) return;
    if (typeof v !== "string" || v.length > 60 || /\d{11}/.test(v))
      throw new BadRequestException("能力信息限60字，不能包含手机号");
    return v.trim();
  };
  return {
    maps: field(input.maps),
    skills: field(input.skills),
    voice: field(input.voice),
    experience: field(input.experience),
    album,
    workerNickname: name,
    workerAvatar: avatar,
    bio: intro
  };
}
export function handleProfileConflict(error: unknown): never {
  if ((error as { code?: string })?.code === "P2002")
    throw new ConflictException("打手昵称已被使用，请更换昵称");
  throw error;
}
