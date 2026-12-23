import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ComponentType,
} from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
  type ViewInstance,
} from 'react-native';
import {
  TrueSheet,
  type DetentChangeEvent,
  type DidPresentEvent,
  type DragBeginEvent,
  type DragEndEvent,
  type WillPresentEvent,
} from '@lodev09/react-native-true-sheet';
import {
  ReanimatedTrueSheet,
  useReanimatedTrueSheet,
} from '@lodev09/react-native-true-sheet/reanimated';
import Animated, {
  FadeInLeft,
  LinearTransition,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { TrueSheetProvider } from '@lodev09/react-native-true-sheet';
import { ReanimatedTrueSheetProvider } from '@lodev09/react-native-true-sheet/reanimated';

import { Button, ButtonGroup, DemoContent, Footer, Header, Spacer, Text } from '../components';
import {
  BLUE,
  DARK,
  GAP,
  HEADER_HEIGHT,
  SPACING,
  followSheet,
  useInputAlignmentRect,
} from '../utils';

import {
  BasicSheet,
  FlatListSheet,
  GestureSheet,
  PromptSheet,
  ScrollViewSheet,
} from '../components/sheets';

const AnimatedButton = Animated.createAnimatedComponent(TouchableOpacity);

interface LogEntry {
  id: number;
  text: string;
}

const LOG_FLASH_MS = 900;
const LOG_IDLE_COLOR = 'rgba(0, 0, 0, 0.55)';

const LogLine = ({ text }: { text: string }) => {
  const age = useSharedValue(0);
  useEffect(() => {
    age.value = withTiming(1, { duration: LOG_FLASH_MS });
  }, [age]);
  const animatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(age.value, [0, 1], [BLUE, LOG_IDLE_COLOR]),
  }));
  return (
    <Animated.View
      entering={FadeInLeft.duration(180)}
      layout={LinearTransition.duration(180)}
      style={[styles.logLine, animatedStyle]}
    >
      <Text style={styles.logText} numberOfLines={1}>
        {text}
      </Text>
    </Animated.View>
  );
};

export interface MapScreenProps {
  MapComponent: ComponentType<{ style?: StyleProp<ViewStyle> }>;
  onNavigateToModal?: () => void;
  onNavigateToSheetStack?: () => void;
  onNavigateToTest?: () => void;
  onNavigateToTestStack?: () => void;
}

const MapScreenInner = ({
  MapComponent,
  onNavigateToModal,
  onNavigateToSheetStack,
  onNavigateToTest,
  onNavigateToTestStack,
}: MapScreenProps) => {
  const { width, height } = useWindowDimensions();
  const { animatedPosition } = useReanimatedTrueSheet();

  const isTablet = Math.min(width, height) >= 600;

  const sheetRef = useRef<TrueSheet>(null);
  const floatingControlRef = useRef<ComponentRef<typeof View>>(null);
  const contentRef = useRef<ComponentRef<typeof View>>(null);

  const basicSheet = useRef<TrueSheet>(null);
  const promptSheet = useRef<TrueSheet>(null);
  const scrollViewSheet = useRef<TrueSheet>(null);
  const flatListSheet = useRef<TrueSheet>(null);
  const gestureSheet = useRef<TrueSheet>(null);

  const basicButton = useRef<ViewInstance>(null);
  const flatListButton = useRef<ViewInstance>(null);
  const inputRect = useInputAlignmentRect();

  const [anchorLeft, setAnchorLeft] = useState(false);
  const [scrollViewLoading, setScrollViewLoading] = useState(false);
  const [showExtraContent, setShowExtraContent] = useState(false);

  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logIdRef = useRef(0);
  const log = useCallback((text: string) => {
    const id = logIdRef.current++;
    setLogs((prev) => [{ id, text }, ...prev].slice(0, 6));
    setTimeout(() => {
      setLogs((prev) => prev.filter((e) => e.id !== id));
    }, 4000);
  }, []);

  const presentBasicSheet = async (index = 0) => {
    await basicSheet.current?.present(index);
    log('basic sheet presented');
  };

  const rapidPresentDismiss = async () => {
    for (let i = 0; i < 5; i++) {
      await basicSheet.current?.present(0);
      await basicSheet.current?.dismiss();
    }
    await basicSheet.current?.present(0);
  };

  const presentScrollViewSheet = () => {
    setScrollViewLoading(true);
    requestAnimationFrame(async () => {
      await scrollViewSheet.current?.present();
      setScrollViewLoading(false);
    });
  };

  const maxContentWidth = anchorLeft ? width * 0.4 : 500;
  const sheetOffset = isTablet ? -(width - maxContentWidth) / 2 + SPACING : 0;

  const getTranslateY = (position: number) => {
    'worklet';
    return Math.min(-HEADER_HEIGHT, position - height);
  };

  const followStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: getTranslateY(animatedPosition.value) }],
  }));

  // Not a `translateX`, as `followSheet` replaces the whole transform
  const anchorStyle = useAnimatedStyle(() => ({
    right: withSpring(SPACING - (anchorLeft ? sheetOffset * 2 : sheetOffset), {
      damping: 500,
      stiffness: 1000,
      mass: 3,
      overshootClamping: true,
    }),
  }));

  return (
    <View style={styles.container}>
      <MapComponent style={styles.map} />
      {__DEV__ && (
        <View pointerEvents="none" style={styles.logContainer}>
          {logs.map((entry) => (
            <LogLine key={entry.id} text={entry.text} />
          ))}
        </View>
      )}
      <AnimatedButton
        ref={floatingControlRef}
        activeOpacity={0.6}
        style={[styles.floatingControl, anchorStyle, followStyle]}
        onPress={() => sheetRef.current?.present(0)}
      />
      <ReanimatedTrueSheet
        name="main"
        detents={['peek', 'auto', 1]}
        ref={sheetRef}
        footer={
          <Footer
            onTouchStart={(e) => log(`footer touchStart y:${Math.round(e.nativeEvent.pageY)}`)}
            onPressIn={() => log('footer pressIn')}
            onPressOut={() => log('footer pressOut')}
            onPress={() => log('footer pressed')}
          />
        }
        footerStyle={styles.footer}
        initialDetentIndex={0}
        placement={anchorLeft ? 'leading' : 'center'}
        maxContentWidth={maxContentWidth}
        dimmedDetentIndex={1}
        detentBackgrounds={[null, null, BLUE]}
        style={styles.sheet}
        detached
        dismissible={false}
        onWillPresent={(e: WillPresentEvent) => {
          log(
            `willPresent i:${e.nativeEvent.index} d:${e.nativeEvent.detent} y:${Math.round(e.nativeEvent.position)}`
          );
        }}
        onDidPresent={(e: DidPresentEvent) => {
          log(
            `didPresent i:${e.nativeEvent.index} d:${e.nativeEvent.detent} y:${Math.round(e.nativeEvent.position)}`
          );
        }}
        onDidFocus={() => log('didFocus')}
        onWillFocus={() => log('willFocus')}
        onWillBlur={() => log('willBlur')}
        onDidBlur={() => log('didBlur')}
        onMount={() => log('mounted')}
        onDetentChange={(e: DetentChangeEvent) => {
          log(
            `detentChange i:${e.nativeEvent.index} d:${e.nativeEvent.detent} y:${Math.round(e.nativeEvent.position)}`
          );
        }}
        onDragBegin={(e: DragBeginEvent) => {
          // On web, keeps the button from trailing the sheet
          followSheet(floatingControlRef.current, contentRef.current, getTranslateY);
          log(
            `dragBegin i:${e.nativeEvent.index} d:${e.nativeEvent.detent} y:${Math.round(e.nativeEvent.position)}`
          );
        }}
        onDragEnd={(e: DragEndEvent) => {
          log(
            `dragEnd i:${e.nativeEvent.index} d:${e.nativeEvent.detent} y:${Math.round(e.nativeEvent.position)}`
          );
        }}
        onWillDismiss={() => log('willDismiss')}
        onDidDismiss={() => log('didDismiss')}
        header={<Header />}
      >
        <ScrollView
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          alwaysBounceVertical={false}
          contentContainerStyle={styles.content}
        >
          <View ref={contentRef} style={styles.heading}>
            <Text style={styles.title}>True Sheet</Text>
            <Text style={styles.subtitle}>The true native bottom sheet experience.</Text>
          </View>
          <Button
            ref={basicButton}
            text="TrueSheet View"
            hint="Long press to stress test"
            onPress={() => presentBasicSheet(0)}
            onLongPress={rapidPresentDismiss}
          />
          <Button text="Open Modal" onPress={onNavigateToModal} />
          <Button text="Sheet Navigator" onPress={onNavigateToSheetStack} />
          {isTablet && (
            <ButtonGroup>
              <Button text="Leading" onPress={() => setAnchorLeft(true)} />
              <Button text="Center" onPress={() => setAnchorLeft(false)} />
            </ButtonGroup>
          )}
          <ButtonGroup>
            <Button text="Test Screen" onPress={onNavigateToTest} />
            <Button text="Test Stack" onPress={onNavigateToTestStack} />
          </ButtonGroup>
          <Spacer />
          <ButtonGroup>
            <Button text="Prompt" onPress={() => promptSheet.current?.present()} />
            <Button text="Gestures" onPress={() => gestureSheet.current?.present()} />
          </ButtonGroup>
          <ButtonGroup>
            <Button
              text="ScrollView"
              loading={scrollViewLoading}
              disabled={scrollViewLoading}
              onPress={presentScrollViewSheet}
            />
            <Button
              ref={flatListButton}
              text="FlatList"
              onPress={() => flatListSheet.current?.present()}
            />
          </ButtonGroup>
          <Spacer />
          {showExtraContent && <DemoContent text="Extra content that changes height" />}
          <ButtonGroup>
            <Button
              text={showExtraContent ? 'Remove Content' : 'Add Content'}
              onPress={() => setShowExtraContent(!showExtraContent)}
            />
            <Button text="Expand" onPress={() => sheetRef.current?.resize(2)} />
          </ButtonGroup>
          <ButtonGroup>
            <Button text="Collapse" onPress={() => sheetRef.current?.resize(0)} />
            <Button text="Dismiss" onPress={() => sheetRef.current?.dismiss()} />
          </ButtonGroup>
          <BasicSheet
            ref={basicSheet}
            transitionRef={basicButton}
            // The button turns into the header's input
            transitionOptions={{ alignmentRect: inputRect(SPACING) }}
            onNavigateToModal={onNavigateToModal}
            onNavigateToTest={onNavigateToTest}
          />
          <PromptSheet ref={promptSheet} />
          <ScrollViewSheet ref={scrollViewSheet} />
          <FlatListSheet
            ref={flatListSheet}
            transitionRef={flatListButton}
            // The button turns into the search input below the header
            transitionOptions={{ alignmentRect: inputRect(HEADER_HEIGHT) }}
          />
          <GestureSheet ref={gestureSheet} />
        </ScrollView>
      </ReanimatedTrueSheet>
    </View>
  );
};

export const MapScreen = (props: MapScreenProps) => {
  return (
    <TrueSheetProvider>
      <ReanimatedTrueSheetProvider>
        <MapScreenInner {...props} />
      </ReanimatedTrueSheetProvider>
    </TrueSheetProvider>
  );
};

const styles = StyleSheet.create({
  floatingControl: {
    position: 'absolute',
    bottom: SPACING,
    height: SPACING * 3,
    width: SPACING * 3,
    borderRadius: (SPACING * 3) / 2,
    backgroundColor: Platform.select({ ios: 'rgba(0, 0, 0, 0.3)', default: DARK }),
    borderColor: 'rgba(255, 255, 255, 0.3)',
    borderWidth: Platform.select({ ios: StyleSheet.hairlineWidth }),
    elevation: 4,
  },
  container: {
    backgroundColor: BLUE,
    justifyContent: 'center',
    flex: 1,
  },
  map: StyleSheet.absoluteFill,
  sheet: { flex: 1 },
  content: {
    padding: SPACING,
    gap: GAP,
  },
  footer: {
    backgroundColor: DARK,
  },
  heading: {
    marginBottom: SPACING,
  },
  title: {
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '500',
  },
  subtitle: {
    lineHeight: 24,
    opacity: 0.6,
  },
  logContainer: {
    position: 'absolute',
    top: Platform.select({ ios: 60, default: 30 }),
    left: SPACING,
    right: SPACING,
    gap: 4,
    alignItems: 'flex-start',
    zIndex: 10,
  },
  logLine: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    maxWidth: '100%',
  },
  logText: {
    color: 'white',
    fontSize: 11,
    letterSpacing: 0.2,
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
  },
});
