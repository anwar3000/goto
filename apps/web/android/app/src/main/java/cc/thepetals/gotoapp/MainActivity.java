package cc.thepetals.gotoapp;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        registerPlugin(GotoPlugin.class);
        super.onCreate(state);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                // The page closes its top-most panel first; with nothing left to close, GoTo steps into the background.
                bridge.getWebView().evaluateJavascript("!window.dispatchEvent(new CustomEvent('goto:back',{cancelable:true}))", handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
            }
        });
    }
}
