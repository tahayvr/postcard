import QtQuick
import QtQuick.Controls as QQC
import qs.Commons
import qs.Commons as Commons
import "controls"
import "../lib/Model.js" as Model
import "../lib/Redact.js" as Redact

// The middle of the header: what the current tool is for, rather than a fixed
// strip of controls. With nothing to draw on, or with the move tool, that is
// the ways to get a picture in; with a tool picked, it is that tool's options,
// which is why the inspector on the right is only about the picture itself.
Loader {
    id: opts

    property var doc
    property bool hasLastRegion: false

    signal captureRequested(string mode)
    signal codeRequested()
    signal openRequested()
    signal autoRedactRequested()
    signal cropRequested()
    signal uncropRequested()
    signal eyedropRequested(var done)
    signal addShotRequested(string how)

    readonly property var inkTools: ["arrow", "box", "ellipse", "highlight", "text", "step"]

    // The mark in hand, if one is selected: the strip is then about that
    // rather than about the tool, so a mark can be restyled after the fact.
    readonly property var picked: {
        doc.selectedId;
        doc.annotationRevision;
        return doc.hasContent ? doc.selectedAnnotation() : null;
    }
    readonly property string subject: opts.picked ? String(opts.picked.kind) : doc.tool
    readonly property color ink: (opts.picked && opts.picked.color && opts.picked.color !== "")
                                 ? opts.picked.color : doc.inkColor
    readonly property real stroke: opts.picked ? opts.picked.width : doc.inkWidth
    readonly property string arrowStyle: (opts.picked && opts.picked.style && opts.picked.style !== "")
                                         ? opts.picked.style : doc.arrowStyle
    readonly property string textFont: (opts.picked && opts.picked.kind === "text" && opts.picked.font)
                                       ? opts.picked.font : doc.textFont
    readonly property string textStyle: (opts.picked && opts.picked.kind === "text")
                                        ? Model.textStyle(opts.picked) : doc.textStyle
    readonly property string redactStyle: (opts.picked && opts.picked.kind === "redact")
                                          ? Model.redactStyle(opts.picked) : doc.redactStyle
    readonly property bool shapeFill: (opts.picked && (opts.picked.kind === "box" || opts.picked.kind === "ellipse"))
                                      ? !!opts.picked.fill : doc.shapeFill
    readonly property real shapeCorner: (opts.picked && opts.picked.kind === "box")
                                        ? Model.boxRadius(opts.picked, opts.picked.width) : doc.shapeCorner

    // Both at once: what is in hand changes, and so does what the next mark
    // will be made with.
    function setInk(c) {
        doc.inkColor = c;
        doc.styleSelection("color", String(c));
    }
    // As in the inspector: every pick in one visit to the picker replaces the
    // color that visit saved, so dragging across the field keeps one color,
    // not every color it passed over.
    property bool pickerFresh: true

    function keepInk(hex) {
        opts.setInk(hex);
        doc.inkColors = Model.rememberColor(doc.inkColors, hex, !opts.pickerFresh,
                                            Model.INK_COLORS_KEPT);
        opts.pickerFresh = false;
    }

    function forgetInk(hex) {
        doc.inkColors = Model.forgetColor(doc.inkColors, hex);
        opts.pickerFresh = true;
    }

    function setStroke(v) {
        doc.inkWidth = v;
        doc.styleSelection("width", v);
    }

    sourceComponent: {
        if (!doc.hasContent) return captureComp;
        if (opts.subject === "crop") return cropComp;
        if (opts.subject === "spotlight") return spotlightComp;
        if (opts.subject === "redact") return redactComp;
        if (opts.inkTools.indexOf(opts.subject) !== -1) return inkComp;
        return captureComp;
    }

    // A strip that changes under the pointer is easy to miss; fade each one in.
    onSourceComponentChanged: fade.restart()
    NumberAnimation {
        id: fade
        target: opts
        property: "opacity"
        from: 0.2
        to: 1
        duration: 140
    }

    Component {
        id: captureComp
        // Grouped by what they bring in: a screenshot, text, another picture.
        Row {
            spacing: Ui.section
            Row {
                spacing: Ui.gap
                IconButton { glyph: "\u{F0489}"; tip: "Capture a region"; onClicked: opts.captureRequested("region") }
                IconButton { glyph: "\uf2d0"; tip: "Capture a window"; onClicked: opts.captureRequested("windows") }
                IconButton {
                    visible: opts.hasLastRegion
                    glyph: "\uf1da"
                    tip: "Capture the last region again"
                    onClicked: opts.captureRequested("last")
                }

                // Joined, since the delay belongs to Screen alone: region and
                // window pickers wait for a click anyway, which closes any menu.
                Row {
                    IconButton {
                        glyph: "\u{F0379}"
                        tip: CaptureDelay.seconds
                             ? "Capture the whole screen in " + CaptureDelay.seconds + " seconds"
                             : "Capture the whole screen"
                        onClicked: opts.captureRequested("fullscreen")
                    }
                    Rectangle { width: 1; height: Ui.button; color: Ui.hairline }
                    IconButton {
                        label: CaptureDelay.label(CaptureDelay.seconds)
                        rest: Ui.fillRaised
                        active: CaptureDelay.seconds > 0
                        tip: CaptureDelay.seconds
                             ? "Screen waits " + CaptureDelay.seconds + " seconds, click to change"
                             : "Screen captures at once, click to add a delay"
                        onClicked: CaptureDelay.cycle()
                    }
                }
            }
            IconButton { glyph: "\uf121"; tip: "Selected text as a code card"; onClicked: opts.codeRequested() }
            Row {
                spacing: Ui.gap
                // Another shot beside the one on the card, rather than in its
                // place like the buttons before it.
                IconButton {
                    id: addShot
                    visible: opts.doc.hasContent && opts.doc.kind === "shot"
                    glyph: "\uf067"
                    tip: "Put another shot beside this one"
                    active: addMenu.opened
                    onClicked: addMenu.opened ? addMenu.close() : addMenu.open()

                    QQC.Popup {
                        id: addMenu
                        y: addShot.height + Ui.gap
                        padding: Ui.gap
                        focus: true
                        closePolicy: QQC.Popup.CloseOnEscape | QQC.Popup.CloseOnPressOutside
                        background: Rectangle {
                            color: Commons.Color.menu && Commons.Color.menu.background ? Commons.Color.menu.background : Commons.Color.background
                            border.width: 1
                            border.color: Ui.borderActive
                        }
                        Column {
                            spacing: Ui.gap
                            Repeater {
                                model: [{ key: "region", label: "Region" }, { key: "windows", label: "Window" }]
                                       .concat(opts.hasLastRegion ? [{ key: "last", label: "Last region" }] : [])
                                       .concat([{ key: "fullscreen", label: "Screen" }, { key: "file", label: "File" }])
                                IconButton {
                                    required property var modelData
                                    width: Style.space(110)
                                    label: modelData.label
                                    onClicked: {
                                        addMenu.close();
                                        opts.addShotRequested(modelData.key);
                                    }
                                }
                            }
                        }
                    }
                }
                IconButton { glyph: "\uf1c5"; tip: "Open a file"; onClicked: opts.openRequested() }
            }
        }
    }

    Component {
        id: inkComp
        Row {
            spacing: Ui.row

            Row {
                anchors.verticalCenter: parent.verticalCenter
                spacing: Ui.gap
                visible: opts.subject === "text"
                Repeater {
                    model: Model.TEXT_FONTS
                    IconButton {
                        required property var modelData
                        label: modelData.label
                        tip: modelData.family
                        active: opts.textFont === modelData.key
                        onClicked: opts.doc.setTextFont(modelData.key)
                    }
                }
            }

            // What a label sits on: outlined glyphs, a cream pill, or nothing.
            Row {
                anchors.verticalCenter: parent.verticalCenter
                spacing: Ui.gap
                visible: opts.subject === "text"
                Repeater {
                    model: Model.TEXT_STYLES
                    IconButton {
                        required property var modelData
                        label: modelData.label
                        tip: modelData.key === "pill" ? "On a cream pill, readable on any picture"
                           : modelData.key === "plain" ? "Bare glyphs" : "Outlined glyphs"
                        active: opts.textStyle === modelData.key
                        onClicked: opts.doc.setTextStyle(modelData.key)
                    }
                }
            }

            // A box or an ellipse can be filled in; only a box has corners.
            Row {
                anchors.verticalCenter: parent.verticalCenter
                spacing: Ui.gap
                visible: opts.subject === "box" || opts.subject === "ellipse"
                IconButton {
                    glyph: opts.subject === "ellipse" ? "\u{F0765}" : "\u{F0764}"
                    tip: opts.shapeFill ? "Filled in, click for an outline" : "Fill it in"
                    active: opts.shapeFill
                    onClicked: opts.doc.setShapeFill(!opts.shapeFill)
                }
                InlineSlider {
                    visible: opts.subject === "box"
                    label: "Corner"
                    value: opts.shapeCorner
                    from: 0; to: Model.MAX_CORNER
                    trackWidth: Style.space(70)
                    onMoved: function (v) { opts.doc.setShapeCorner(Math.round(v)); }
                }
            }

            // A highlight takes the height of the text line it is drawn over,
            // read off the picture once it is let go.
            IconButton {
                anchors.verticalCenter: parent.verticalCenter
                visible: opts.subject === "highlight" && opts.doc.kind === "shot"
                glyph: "\u{F0284}"
                tip: opts.doc.highlightSnap ? "Snapping to the line of text under it, click to draw freely"
                                            : "Snap to the line of text under it"
                active: opts.doc.highlightSnap
                onClicked: opts.doc.highlightSnap = !opts.doc.highlightSnap
            }

            // Only arrows have more than one shape to draw.
            Row {
                anchors.verticalCenter: parent.verticalCenter
                spacing: Ui.gap
                visible: opts.subject === "arrow"
                Repeater {
                    model: Model.ARROW_STYLES
                    IconButton {
                        required property var modelData
                        glyph: modelData.glyph
                        tip: modelData.label
                        active: opts.arrowStyle === modelData.key
                        onClicked: opts.doc.setArrowStyle(modelData.key)
                    }
                }
            }

            Row {
                anchors.verticalCenter: parent.verticalCenter
                spacing: Ui.gap
                Repeater {
                    model: ["#ff5f56", "#ffbd2e", "#27c93f", "#4aa6c7", "#b0577f", "#ffffff", "#111111"]
                    Swatch {
                        required property var modelData
                        swatchColor: modelData
                        active: Qt.colorEqual(opts.ink, modelData)
                        onPicked: opts.setInk(modelData)
                    }
                }
                Swatch {
                    swatchColor: Commons.Color.accent
                    active: Qt.colorEqual(opts.ink, Commons.Color.accent)
                    onPicked: opts.setInk(Commons.Color.accent)
                }

                Repeater {
                    model: opts.doc.inkColors
                    UserSwatch {
                        required property var modelData
                        swatchColor: modelData
                        active: Qt.colorEqual(opts.ink, modelData)
                        onPicked: opts.setInk(modelData)
                        onRemoved: opts.forgetInk(modelData)
                    }
                }

                IconButton {
                    id: addInk
                    glyph: "\uf067"
                    tip: "Pick your own color"
                    active: inkPopup.opened
                    implicitWidth: Ui.swatch
                    implicitHeight: Ui.swatch
                    onClicked: {
                        if (inkPopup.opened) { inkPopup.close(); return; }
                        opts.pickerFresh = true;
                        inkPopup.open();
                    }

                    QQC.Popup {
                        id: inkPopup
                        x: Math.round((addInk.width - width) / 2)
                        y: addInk.height + Ui.gap
                        width: Ui.popover
                        padding: Ui.pad
                        // Escape closes the picker rather than the editor.
                        focus: true
                        closePolicy: QQC.Popup.CloseOnEscape | QQC.Popup.CloseOnPressOutside

                        background: Rectangle {
                            color: Commons.Color.menu && Commons.Color.menu.background ? Commons.Color.menu.background : Commons.Color.background
                            border.width: 1
                            border.color: Ui.borderActive
                        }

                        ColorPicker {
                            width: inkPopup.availableWidth
                            value: String(opts.ink)
                            onEdited: function (hex) { opts.setInk(hex); }
                            onCommitted: function (hex) { opts.keepInk(hex); }
                            onEyedropRequested: {
                                opts.eyedropRequested(function (hex) {
                                    opts.pickerFresh = true;
                                    opts.keepInk(hex);
                                });
                            }
                        }
                    }
                }
            }

            InlineSlider {
                // Neither a step badge nor a label has a stroke; both are
                // sized by the handles on them.
                visible: opts.subject !== "step" && opts.subject !== "text"
                label: "Stroke"
                value: opts.stroke
                from: 1; to: 16
                onMoved: function (v) { opts.setStroke(Math.round(v)); }
            }
        }
    }

    Component {
        id: spotlightComp
        Row {
            spacing: Ui.row

            Row {
                anchors.verticalCenter: parent.verticalCenter
                spacing: Ui.gap
                IconButton {
                    glyph: "\u{F0763}"
                    tip: "Rectangular spotlight"
                    active: opts.doc.spotShape === "rect"
                    onClicked: opts.doc.spotShape = "rect"
                }
                IconButton {
                    glyph: "\u{F14FC}"
                    tip: "Rounded spotlight"
                    active: opts.doc.spotShape === "rounded"
                    onClicked: opts.doc.spotShape = "rounded"
                }
                IconButton {
                    glyph: "\u{F0766}"
                    tip: "Round spotlight"
                    active: opts.doc.spotShape === "ellipse"
                    onClicked: opts.doc.spotShape = "ellipse"
                }
            }

            // Magnifying, each spotlight shows what is under its middle at
            // that zoom, in its own place: there is no second lens to set.
            Row {
                anchors.verticalCenter: parent.verticalCenter
                spacing: Ui.gap
                IconButton {
                    glyph: "\uf00e"
                    tip: opts.doc.spotZoom > 1 ? "Magnifying what is under each spotlight, click to stop"
                                               : "Magnify what is under each spotlight"
                    active: opts.doc.spotZoom > 1
                    onClicked: opts.doc.spotZoom = opts.doc.spotZoom > 1 ? 1 : Model.SPOT_ZOOMS[0]
                }
                Repeater {
                    model: opts.doc.spotZoom > 1 ? Model.SPOT_ZOOMS : []
                    IconButton {
                        required property var modelData
                        label: modelData + "\u00d7"
                        tip: "Zoom " + modelData + " times"
                        active: opts.doc.spotZoom === modelData
                        onClicked: opts.doc.spotZoom = modelData
                    }
                }
            }

            IconButton {
                anchors.verticalCenter: parent.verticalCenter
                glyph: "\u{F00CE}"
                tip: opts.doc.spotRing ? "Ring around each spotlight, click to remove" : "Add a ring around each spotlight"
                active: opts.doc.spotRing
                onClicked: opts.doc.spotRing = !opts.doc.spotRing
            }

            InlineSlider {
                label: "Dim"
                value: opts.doc.spotDim
                from: 0; to: 90
                suffix: "%"
                onMoved: function (v) { opts.doc.spotDim = Math.round(v); }
            }
        }
    }

    Component {
        id: cropComp
        Row {
            spacing: Ui.gap

            Text {
                anchors.verticalCenter: parent.verticalCenter
                text: opts.doc.cropUsable
                      ? Math.round(opts.doc.cropRect.width) + " \u00d7 " + Math.round(opts.doc.cropRect.height) + " px"
                      : "Drag over the part to keep"
                color: opts.doc.cropUsable ? Ui.text : Ui.textMuted
                font.family: Style.font.family
                font.pixelSize: Style.font.bodySmall
            }

            IconButton {
                glyph: "\uf125"
                primary: opts.doc.cropUsable
                enabled: opts.doc.cropUsable
                tip: "Keep the selection (Enter)"
                onClicked: opts.cropRequested()
            }

            IconButton {
                visible: opts.doc.cropped
                glyph: "\u{F0293}"
                tip: "Back to the picture as it came in"
                onClicked: opts.uncropRequested()
            }
        }
    }

    Component {
        id: redactComp
        Row {
            spacing: Ui.gap

            // Blocks or a flat fill, for the next hidden area and the one in
            // hand.
            Row {
                anchors.verticalCenter: parent.verticalCenter
                spacing: Ui.gap
                Repeater {
                    model: Model.REDACT_STYLES
                    IconButton {
                        required property var modelData
                        label: modelData.label
                        tip: modelData.key === "solid" ? "A flat block that leaks nothing, not even a word's shape"
                                                       : "One color per block"
                        active: opts.redactStyle === modelData.key
                        onClicked: opts.doc.setRedactStyle(modelData.key)
                    }
                }
            }
            Rectangle { width: 1; height: Ui.button; color: Ui.hairline; anchors.verticalCenter: parent.verticalCenter }

            // OCR has no text to find on a code card, so there only the
            // manual blocks are on offer.
            Text {
                anchors.verticalCenter: parent.verticalCenter
                visible: opts.doc.kind !== "shot"
                text: "Drag over anything to hide it"
                color: Ui.textMuted
                font.family: Style.font.family
                font.pixelSize: Style.font.bodySmall
            }

            Repeater {
                model: opts.doc.kind === "shot" ? Redact.CLASSES : []
                Chip {
                    required property var modelData
                    anchors.verticalCenter: parent.verticalCenter
                    label: modelData.short
                    on: opts.doc.redactClasses.indexOf(modelData.key) !== -1
                    onToggled: {
                        var c = opts.doc.redactClasses.slice();
                        var i = c.indexOf(modelData.key);
                        if (i === -1) c.push(modelData.key); else c.splice(i, 1);
                        opts.doc.redactClasses = c;
                    }
                }
            }

            IconButton {
                visible: opts.doc.kind === "shot"
                glyph: "\u{F00B5}"
                tip: "Find and hide: pixelate everything the classes beside it match"
                onClicked: opts.autoRedactRequested()
            }
        }
    }
}
