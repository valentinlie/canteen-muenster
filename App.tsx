import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { MenuScreen } from "@/screens/MenuScreen";
import { CanteenOrderProvider } from "@/settings/canteenOrder";
import { PriceCategoryProvider } from "@/settings/priceCategory";
import { ThemeProvider } from "@/theme";

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <PriceCategoryProvider>
          <CanteenOrderProvider>
            {/* Header is dark/coloured in both schemes, so light status-bar
                content works for light and dark mode alike. */}
            <StatusBar style="light" />
            <MenuScreen />
          </CanteenOrderProvider>
        </PriceCategoryProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
