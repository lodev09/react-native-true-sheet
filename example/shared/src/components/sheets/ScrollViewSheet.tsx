import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import {
  StyleSheet,
  ScrollView,
  RefreshControl,
  View,
  Text,
  Image,
  ActivityIndicator,
  Platform,
  Pressable,
  type ScrollViewInstance,
} from 'react-native';
import { TrueSheet, TrueSheetPeek, type TrueSheetProps } from '@lodev09/react-native-true-sheet';

import {
  BORDER_RADIUS,
  DARK,
  DARK_GRAY,
  GAP,
  GRAY,
  HAS_SCROLL_EDGE_EFFECTS,
  HEADER_HEIGHT,
  LIGHT_GRAY,
  SPACING,
  times,
} from '../../utils';
import { Button } from '../Button';
import { Footer, FooterPill } from '../Footer';
import { Header } from '../Header';
import { Text as ThemedText } from '../Text';

interface ScrollViewSheetProps extends TrueSheetProps {}

const HeavyItem = ({ index }: { index: number }) => {
  const [imageLoaded, setImageLoaded] = useState(false);
  const sheet = useRef<TrueSheet>(null);

  return (
    <Pressable style={styles.item} onPress={() => console.log(`HeavyItem #${index + 1} pressed!`)}>
      <View style={styles.imageContainer}>
        {!imageLoaded && <ActivityIndicator style={styles.loader} size="small" />}
        <Image
          source={{ uri: `https://picsum.photos/seed/${index}/400/300` }}
          style={styles.image}
          onLoad={() => setImageLoaded(true)}
        />
      </View>
      <Pressable style={styles.itemContent} onPress={() => sheet.current?.present()}>
        <Text style={styles.itemTitle}>Item #{index + 1}</Text>
        <Text style={styles.itemDescription}>
          Complex component with images and text to test heavy rendering and lazy loading.
        </Text>
      </Pressable>
      <TrueSheet ref={sheet} detents={[0.5]} backgroundColor={Platform.select({ android: DARK })}>
        <View style={styles.placeholder}>
          <ThemedText style={styles.placeholderText}>Sheet content</ThemedText>
        </View>
      </TrueSheet>
    </Pressable>
  );
};

const CARD_WIDTH = SPACING * 11;
const CARD_SNAP = CARD_WIDTH + GAP;

const Card = ({ index }: { index: number }) => (
  <Pressable style={styles.card} onPress={() => console.log(`Card #${index + 1} pressed!`)}>
    <Image
      source={{ uri: `https://picsum.photos/seed/card-${index}/400/400` }}
      style={styles.cardImage}
    />
    <View style={styles.cardContent}>
      <Text style={styles.cardTitle}>Card #{index + 1}</Text>
      <Text style={styles.cardCaption}>Swipe horizontally</Text>
    </View>
  </Pressable>
);

// Horizontal scrolling inside the sheet — the sheet should not drag while
// the carousel is panning sideways.
const Carousel = () => (
  <View style={styles.carousel}>
    <ThemedText style={styles.sectionTitle}>Featured</ThemedText>
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={CARD_SNAP}
      decelerationRate="fast"
      style={styles.carouselScroll}
      contentContainerStyle={styles.carouselContent}
    >
      {times(10, (i) => (
        <Card key={i} index={i} />
      ))}
    </ScrollView>
  </View>
);

export const ScrollViewSheet = forwardRef<TrueSheet, ScrollViewSheetProps>((props, ref) => {
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const [showList, setShowList] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 2000);
  }, []);

  // iOS: the list mounts as the sheet expands. Its views must appear in place,
  // not grow in from a zero frame inside the resize animation.
  useEffect(() => {
    if (showList && Platform.OS !== 'web') TrueSheet.resize('scrollview', 1);
  }, [showList]);

  return (
    <TrueSheet
      ref={ref}
      detents={['peek', 1]}
      name="scrollview"
      style={styles.sheet}
      scrollableRef={scrollViewRef}
      scrollableOptions={{
        scrollingExpandsSheet: false,
        bottomScrollEdgeEffect: 'soft',
        topScrollEdgeEffect: 'soft',
      }}
      backgroundColor={Platform.select({ android: DARK })}
      header={<Header />}
      headerStyle={styles.bar}
      headerOptions={{ position: 'absolute' }}
      footer={
        // The footer is transparent with scroll edge effects, so it follows the theme
        <Footer themed={HAS_SCROLL_EDGE_EFFECTS}>
          <FooterPill text="Toggle ListView" onPress={() => setShowList(!showList)} />
        </Footer>
      }
      footerStyle={styles.bar}
      footerOptions={{ position: 'absolute' }}
      onDidDismiss={() => console.log('Sheet ScrollView dismissed!')}
      onDidPresent={() => console.log(`Sheet ScrollView presented!`)}
      {...props}
    >
      <View style={styles.wrapper} collapsable={false}>
        {showList ? (
          <ScrollView
            ref={scrollViewRef}
            contentContainerStyle={styles.content}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          >
            {/* Re-measuring while scrolled must not shrink the peek detent */}
            <TrueSheetPeek>
              <Carousel />
            </TrueSheetPeek>
            {times(20, (i) => (
              <HeavyItem key={i} index={i} />
            ))}
          </ScrollView>
        ) : (
          <View style={[styles.placeholder, styles.listPlaceholder]}>
            <ThemedText style={styles.placeholderText}>
              The ScrollView is not mounted yet — mounting it after the sheet has presented tests
              late scrollable detection.
            </ThemedText>
            <TrueSheetPeek>
              <Button text="Show ScrollView" onPress={() => setShowList(true)} />
            </TrueSheetPeek>
          </View>
        )}
      </View>
    </TrueSheet>
  );
});

ScrollViewSheet.displayName = 'ScrollViewSheet';

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
  },
  wrapper: {
    flex: 1,
  },
  // The footer and safe-area insets are applied natively (contentInsetAdjustment)
  content: {
    padding: SPACING,
    paddingTop: HEADER_HEIGHT + SPACING,
    gap: GAP,
  },
  // Transparent where the scroll edge effect shows through
  bar: {
    backgroundColor: HAS_SCROLL_EDGE_EFFECTS ? undefined : DARK_GRAY,
  },
  carousel: {
    gap: GAP,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    // The sheet background is fixed DARK on Android; themed elsewhere
    ...Platform.select({ android: { color: LIGHT_GRAY } }),
  },
  // Bleed past the content padding so cards can scroll edge to edge
  carouselScroll: {
    marginHorizontal: -SPACING,
  },
  carouselContent: {
    paddingHorizontal: SPACING,
    gap: GAP,
  },
  card: {
    width: CARD_WIDTH,
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderRadius: BORDER_RADIUS,
    overflow: 'hidden',
  },
  cardImage: {
    width: '100%',
    height: CARD_WIDTH,
  },
  cardContent: {
    padding: GAP,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#fff',
  },
  cardCaption: {
    fontSize: 13,
    color: GRAY,
    marginTop: 2,
  },
  item: {
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderRadius: BORDER_RADIUS,
    overflow: 'hidden',
  },
  imageContainer: {
    width: '100%',
    height: SPACING * 10,
    position: 'relative',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  loader: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginLeft: -10,
    marginTop: -10,
  },
  itemContent: {
    padding: SPACING,
  },
  itemTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#fff',
    marginBottom: SPACING / 2,
  },
  itemDescription: {
    fontSize: 14,
    color: LIGHT_GRAY,
    lineHeight: 20,
  },
  placeholder: {
    padding: SPACING,
    alignItems: 'center',
  },
  // Clear the absolute header so the message sits in the visible area
  listPlaceholder: {
    flex: 1,
    paddingTop: HEADER_HEIGHT + SPACING * 2,
    gap: SPACING,
  },
  placeholderText: {
    fontSize: 14,
    opacity: 0.5,
    textAlign: 'center',
    // The sheet background is fixed DARK on Android; themed elsewhere
    ...Platform.select({ android: { color: LIGHT_GRAY } }),
  },
});
