import { getDevice } from '@hanskristoffer/nitro-device';
import { Sheet } from '@hanskristoffer/nitro-kit/sheet';
import {
  ModalScreen,
  type HanzioModalScreen,
  type ModalScreenProps,
} from '@hanskristoffer/nitro-ui';
import { ScrollView, Text, View } from '@nucss/nitro-ui';
import { isLiquidGlassSupported } from 'nitro-ui-glass';
import { useSafeAreaInsets, ViewControllerContext, type ViewController } from 'nitro-ui-renderer';
import { useCallback, useState, type ComponentType, type RefAttributes } from 'react';
import { Button, Hint, Page, Panel, Toggle } from './Layout';

function Rows({ long }: { long: boolean }) {
  return (
    <View className="flex flex-col gap-2 px-5 py-3">
      {Array.from({ length: long ? 30 : 2 }, (_, index) => (
        <View className="rounded-2xl bg-paper p-4" key={index}>
          <Text className="text-base font-medium text-ink">{`Row ${index + 1}`}</Text>
        </View>
      ))}
      <Hint>End of sheet</Hint>
    </View>
  );
}

const Host: ComponentType<ModalScreenProps & RefAttributes<HanzioModalScreen>> = ModalScreen;

function IOSSheet({ long, close }: { long: boolean; close: () => void }) {
  const [controller, setController] = useState<ViewController>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Keep the hidden host out of the parent layout while UIKit resizes the sheet.
  const attach = useCallback((host: HanzioModalScreen | null) => {
    if (!host) return;
    const sheet = host.viewController;
    setController(sheet);
    const { width, height } = sheet.view.getFrame();
    setSize({ width, height });
    return sheet.addOnSizeChangedListener(setSize).remove;
  }, []);
  return (
    <Host
      ref={attach}
      presentation="pageSheet"
      detents={[0.45, 1]}
      showGrabber
      onDismiss={close}
      layout={{ position: 'absolute', top: 0, left: 0, ...size }}
      backgroundColor={isLiquidGlassSupported ? undefined : '#ffffff'}
    >
      {controller && (
        <ViewControllerContext.Provider value={controller}>
          <IOSContent long={long} close={close} />
        </ViewControllerContext.Provider>
      )}
    </Host>
  );
}

function IOSContent({ long, close }: { long: boolean; close: () => void }) {
  const safe = useSafeAreaInsets();
  return (
    <View
      className="flex h-full w-full flex-col bg-white/70 pt-6"
      layout={{ paddingBottom: safe.bottom + 12 }}
    >
      <ScrollView className="min-h-0 flex-1" contentInsetAdjustmentBehavior="never">
        <Rows long={long} />
      </ScrollView>
      <View className="shrink-0 px-5 pt-2">
        <Button label="Done" onPress={close} />
      </View>
    </View>
  );
}

export function Sheets() {
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState<'kit' | 'ios'>();
  const close = () => setOpen(undefined);
  const ios = getDevice().getPlatform() === 'ios';
  return (
    <View className="relative flex h-full w-full flex-col">
      <Page>
        <Panel>
          <Toggle label="Show 30 rows" value={long} onChange={setLong} />
          <Hint>Scroll to the end, then return to the first row and drag down to dismiss.</Hint>
          <Button label="Open gesture sheet" onPress={() => setOpen('kit')} />
          {ios && <Button label="Open UIKit sheet" onPress={() => setOpen('ios')} />}
        </Panel>
      </Page>
      <Sheet
        open={open === 'kit'}
        onClose={close}
        accessibilityLabel="Gesture sheet"
        className="bg-white"
        backdropClassName="bg-black/40"
        grabberClassName="bg-subtle"
        renderFooter={(dismiss) => (
          <View className="px-5 pt-2">
            <Button label="Done" onPress={dismiss} />
          </View>
        )}
      >
        <Rows long={long} />
      </Sheet>
      {open === 'ios' && <IOSSheet long={long} close={close} />}
    </View>
  );
}
