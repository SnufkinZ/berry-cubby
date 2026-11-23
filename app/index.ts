// The Intl polyfills load before anything formats text; then Expo Router
// mounts the routes in src/app (docs/ui/design_navigation.md §4.1).
import './src/i18n/intl';
import 'expo-router/entry';
