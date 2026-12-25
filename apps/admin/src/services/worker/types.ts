export type WorkerJoinStatus = "submitted" | "reviewing" | "approved" | "rejected";
export type WorkerStatus = "active" | "disabled";
export type WorkerAssessmentType = "moba" | "fps" | "strategy" | "all-around";

export type WorkerJoinApplication = {
  id: string;
  refNo: string;
  userId: string;
  workerNickname?: string;
  workerAvatar?: string;
  bio?: string;
  realName: string;
  age: number;
  phone: string;
  cardReview?: string;
  idNo: string;
  idCardFrontUrl?: string;
  idCardBackUrl?: string;
  assessmentType: WorkerAssessmentType;
  status: WorkerJoinStatus;
  rejectReason?: string;
  createdAt: string;
  updatedAt: string;
};

export type Worker = {
  grade: string;
  id: string;
  userId: string;
  workerNickname?: string;
  workerAvatar?: string;
  bio?: string;
  realName: string;
  phone: string;
  idNo?: string;
  workerCode?: string;
  album?: string[];
  address?: string;
  idCardFrontUrl?: string;
  idCardBackUrl?: string;
  assessmentType: WorkerAssessmentType;
  joinStatus: WorkerJoinStatus;
  status: WorkerStatus;
  createdAt: string;
  updatedAt: string;
};
