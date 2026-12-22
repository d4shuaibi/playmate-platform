import { View } from "@tarojs/components";
import { GUIDE_SECTIONS } from "./guide-content";
import { navigateToPage } from "../../utils/tab-nav";

export default function Guide() {
  return (
    <View className="flow-page">
      {GUIDE_SECTIONS.map((section) => (
        <View key={section.title} className="flow-card">
          <View className="flow-title">{section.title}</View>
          {section.text}
        </View>
      ))}
      <View
        className="flow-action"
        onClick={() => void navigateToPage("/pages/customer-service/index")}
      >
        联系客服
      </View>
    </View>
  );
}
