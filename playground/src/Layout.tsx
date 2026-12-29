import { Pressable } from '@hanskristoffer/nitro-kit';
import { SwitchView } from '@hanskristoffer/nitro-ui';
import { ScrollView, Text, View } from '@nucss/nitro-ui';
import { useKeyboardInset, useSafeAreaInsets } from 'nitro-ui-renderer';
import type { ReactNode } from 'react';

export const accent = '#384cca';

export function Page({ children }: { children: ReactNode }) {
  const safe = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  return (
    <ScrollView className="h-full w-full bg-paper" contentInsetAdjustmentBehavior="never">
      <View
        className="flex flex-col gap-5"
        layout={{
          paddingTop: safe.top + 20,
          paddingBottom: safe.bottom + keyboard + 32,
          paddingLeft: safe.left + 18,
          paddingRight: safe.right + 18,
        }}
      >
        {children}
      </View>
    </ScrollView>
  );
}

export function Panel({ children }: { children: ReactNode }) {
  return <View className="flex flex-col gap-4 rounded-3xl bg-white p-5">{children}</View>;
}

export function Hint({ children }: { children: string }) {
  return <Text className="text-[15px] leading-5 text-subtle">{children}</Text>;
}

export function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      pressScale
      onPress={onPress}
      accessibilityLabel={label}
      className="flex min-h-12 items-center justify-center rounded-full bg-accent px-5 py-3"
    >
      <Text className="text-base font-semibold text-white">{label}</Text>
    </Pressable>
  );
}

export function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View className="flex flex-row items-center gap-2">
      <Text className="flex-1 text-base font-medium text-ink">{label}</Text>
      <SwitchView
        accessibilityLabel={label}
        tintColor={accent}
        value={value}
        onValueChange={onChange}
      />
    </View>
  );
}
