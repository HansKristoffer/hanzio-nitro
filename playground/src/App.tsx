import { Pressable } from '@hanskristoffer/nitro-kit';
import { HeaderBar } from '@hanskristoffer/nitro-ui';
import { Text, View } from '@nucss/nitro-ui';
import {
  createStackNavigator,
  NavigationContainer,
  useNavigation,
  type StackNavigationProp,
} from 'nitro-ui-navigation';
import { Drawer, DrawerLayout } from './Drawer';
import { Charts, Gestures, Glass, Inputs } from './Examples';
import { Page } from './Layout';
import { Sheets } from './Sheets';

const examples = {
  Sheets: { detail: 'Height, scrolling and dismissal', component: Sheets },
  Glass: { detail: 'Liquid Glass and solid fallback', component: Glass },
  Drawer: { detail: 'Progressive blur, swipes and keyboard', component: Drawer },
  Inputs: { detail: 'Keyboard, switch and slider', component: Inputs },
  Charts: { detail: 'Tap and scrub through bars', component: Charts },
  Gestures: { detail: 'Tap, hold and press feedback', component: Gestures },
};

type Example = keyof typeof examples;
type Routes = Record<'Playground' | Example, undefined>;
const Stack = createStackNavigator<Routes>();
const names = Object.keys(examples) as Example[];

function Catalog() {
  const navigation = useNavigation<StackNavigationProp<Routes>>();
  return (
    <>
      <HeaderBar largeTitle />
      <Page>
        <Text className="text-sm font-semibold text-accent">HANZIO / NATIVE COMPONENTS</Text>
        <View className="flex flex-col gap-3">
          {names.map((name, i) => (
            <Pressable
              key={name}
              pressScale
              accessibilityLabel={name}
              onPress={() => navigation.push(name)}
              className="flex flex-row items-center gap-4 rounded-3xl bg-white p-4"
            >
              <View className="flex h-11 w-11 items-center justify-center rounded-2xl bg-wash">
                <Text className="font-bold text-accent">{String(i + 1).padStart(2, '0')}</Text>
              </View>
              <View className="flex min-w-0 flex-1 flex-col gap-1">
                <Text className="text-lg font-semibold text-ink">{name}</Text>
                <Text className="text-sm text-subtle">{examples[name].detail}</Text>
              </View>
              <Text className="text-2xl text-subtle">›</Text>
            </Pressable>
          ))}
        </View>
      </Page>
    </>
  );
}

export function App() {
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName="Playground"
        layout={({ state, children }) => (
          <DrawerLayout active={state.routes[state.index]?.name === 'Drawer'}>
            {children}
          </DrawerLayout>
        )}
      >
        <Stack.Screen name="Playground" component={Catalog} />
        {names.map((name) => (
          <Stack.Screen key={name} name={name} component={examples[name].component} />
        ))}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
